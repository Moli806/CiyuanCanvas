import type { CiyuanCapability, CiyuanModel } from "./catalog";

export type CiyuanPricingUsageField = {
    type?: string;
    unit?: string;
    enum?: string[];
};

export type CiyuanPricingPluginVariant = {
    plugin_key: string;
    plugin_name?: string;
    icon?: string;
    billing_expr?: string;
    billing_mode?: string;
    billing_usage_schema?: Record<string, CiyuanPricingUsageField>;
};

export type CiyuanPricingEntry = {
    model_name: string;
    quota_type?: number;
    model_ratio?: number;
    model_price?: number;
    completion_ratio?: number;
    enable_groups?: string[];
    billing_mode?: string;
    billing_expr?: string;
    billing_usage_schema?: Record<string, CiyuanPricingUsageField>;
    billing_plugin_variants?: CiyuanPricingPluginVariant[];
    ordinary_pricing?: boolean;
};

export type ModelPriceUnit = "second" | "clip" | "image" | "request";

export type ModelPriceContext = {
    capability?: CiyuanCapability;
    hasReferenceVideo?: boolean;
    resolution?: string;
    seconds?: number;
    count?: number;
    charTier?: string;
    quality?: string;
    texture?: string;
    hasImage?: boolean;
    userGroup?: string;
    groupRatios?: Record<string, number>;
    autoGroups?: string[];
    params?: Record<string, unknown>;
    headers?: Record<string, string>;
    now?: Date;
    spec?: CiyuanModel;
    allowResolutionRange?: boolean;
};

export function resolveAudioCharTier(text: string): "1-200" | "201-500" | "501-1000" | "1001-3000" {
    const length = Array.from(text.trim()).length;
    if (length <= 200) return "1-200";
    if (length <= 500) return "201-500";
    if (length <= 1000) return "501-1000";
    return "1001-3000";
}

export type ResolvedModelPrice = {
    unit: ModelPriceUnit;
    unitPrice: number;
    minUnitPrice: number;
    maxUnitPrice: number;
    isRange: boolean;
    videoInputSurcharge: boolean;
    videoInputMultiplier?: number;
    totalPrice?: number;
    resolution?: string;
    hasBaseFee?: boolean;
};

type TokenType = "num" | "str" | "ident" | "op" | "punct" | "eof";
type Token = { type: TokenType; value: string };
type ExprValue = number | string | boolean | null;

type ExprNode =
    | { kind: "lit"; value: ExprValue }
    | { kind: "ident"; name: string }
    | { kind: "unary"; op: string; arg: ExprNode }
    | { kind: "binary"; op: string; left: ExprNode; right: ExprNode }
    | { kind: "ternary"; cond: ExprNode; yes: ExprNode; no: ExprNode }
    | { kind: "call"; name: string; args: ExprNode[] };

type ExprUsage = {
    seconds: boolean;
    extraSeconds: boolean;
    requests: boolean;
    resolution: boolean;
    imageSize: boolean;
    videoInput: boolean;
    imageCount: boolean;
    fixed: boolean;
    tokens: boolean;
};

type CompiledExpr = {
    ast: ExprNode;
    usage: ExprUsage;
};

const TOKEN_VARS = new Set(["p", "c", "cr", "cc", "cc1h", "cc12h", "len", "img", "img_cr", "img_o", "ai", "ao"]);
const compiledCache = new Map<string, CompiledExpr | null>();
const dateFormatterCache = new Map<string, Intl.DateTimeFormat>();
const WEEKDAY_MAP: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

function tokenize(source: string): Token[] | null {
    const tokens: Token[] = [];
    let index = 0;
    const trimmed = source.trim().replace(/^v1:/i, "").trim();
    while (index < trimmed.length) {
        const ch = trimmed[index];
        if (/\s/.test(ch)) {
            index += 1;
            continue;
        }
        if (/[0-9]/.test(ch) || (ch === "." && /[0-9]/.test(trimmed[index + 1] || ""))) {
            const start = index;
            while (index < trimmed.length && /[0-9.]/.test(trimmed[index])) index += 1;
            if (trimmed[index] === "e" || trimmed[index] === "E") {
                index += 1;
                if (trimmed[index] === "+" || trimmed[index] === "-") index += 1;
                while (index < trimmed.length && /[0-9]/.test(trimmed[index])) index += 1;
            }
            tokens.push({ type: "num", value: trimmed.slice(start, index) });
            continue;
        }
        if (ch === "\"" || ch === "'") {
            const quote = ch;
            index += 1;
            let value = "";
            while (index < trimmed.length && trimmed[index] !== quote) {
                if (trimmed[index] === "\\" && index + 1 < trimmed.length) {
                    const next = trimmed[index + 1];
                    value += next === "n" ? "\n" : next === "t" ? "\t" : next;
                    index += 2;
                } else {
                    value += trimmed[index];
                    index += 1;
                }
            }
            if (trimmed[index] !== quote) return null;
            index += 1;
            tokens.push({ type: "str", value });
            continue;
        }
        if (/[a-zA-Z_]/.test(ch)) {
            const start = index;
            while (index < trimmed.length && /[a-zA-Z0-9_]/.test(trimmed[index])) index += 1;
            tokens.push({ type: "ident", value: trimmed.slice(start, index) });
            continue;
        }
        const two = trimmed.slice(index, index + 2);
        if (["==", "!=", "<=", ">=", "&&", "||"].includes(two)) {
            tokens.push({ type: "op", value: two });
            index += 2;
            continue;
        }
        if ("+-*/%<>!".includes(ch)) {
            tokens.push({ type: "op", value: ch });
            index += 1;
            continue;
        }
        if ("()?:,".includes(ch)) {
            tokens.push({ type: "punct", value: ch });
            index += 1;
            continue;
        }
        return null;
    }
    tokens.push({ type: "eof", value: "" });
    return tokens;
}

function compileExpr(source: string): CompiledExpr | null {
    if (compiledCache.has(source)) return compiledCache.get(source) ?? null;
    const tokens = tokenize(source);
    if (!tokens) {
        compiledCache.set(source, null);
        return null;
    }
    let cursor = 0;
    const usage: ExprUsage = { seconds: false, extraSeconds: false, requests: false, resolution: false, imageSize: false, videoInput: false, imageCount: false, fixed: false, tokens: false };
    const peek = () => tokens[cursor];
    const eat = () => tokens[cursor++];

    const parseTernary = (): ExprNode | null => {
        const cond = parseOr();
        if (!cond) return null;
        if (peek().type === "punct" && peek().value === "?") {
            eat();
            const yes = parseTernary();
            if (!yes || peek().type !== "punct" || peek().value !== ":") return null;
            eat();
            const no = parseTernary();
            if (!no) return null;
            return { kind: "ternary", cond, yes, no };
        }
        return cond;
    };

    const parseOr = (): ExprNode | null => {
        let left = parseAnd();
        while (left && peek().type === "op" && peek().value === "||") {
            const op = eat().value;
            const right = parseAnd();
            if (!right) return null;
            left = { kind: "binary", op, left, right };
        }
        return left;
    };

    const parseAnd = (): ExprNode | null => {
        let left = parseEquality();
        while (left && peek().type === "op" && peek().value === "&&") {
            const op = eat().value;
            const right = parseEquality();
            if (!right) return null;
            left = { kind: "binary", op, left, right };
        }
        return left;
    };

    const parseEquality = (): ExprNode | null => {
        let left = parseRelational();
        while (left && peek().type === "op" && (peek().value === "==" || peek().value === "!=")) {
            const op = eat().value;
            const right = parseRelational();
            if (!right) return null;
            left = { kind: "binary", op, left, right };
        }
        return left;
    };

    const parseRelational = (): ExprNode | null => {
        let left = parseAdditive();
        while (left && peek().type === "op" && (peek().value === "<" || peek().value === "<=" || peek().value === ">" || peek().value === ">=")) {
            const op = eat().value;
            const right = parseAdditive();
            if (!right) return null;
            left = { kind: "binary", op, left, right };
        }
        return left;
    };

    const parseAdditive = (): ExprNode | null => {
        let left = parseMultiplicative();
        while (left && peek().type === "op" && (peek().value === "+" || peek().value === "-")) {
            const op = eat().value;
            const right = parseMultiplicative();
            if (!right) return null;
            left = { kind: "binary", op, left, right };
        }
        return left;
    };

    const parseMultiplicative = (): ExprNode | null => {
        let left = parseUnary();
        while (left && peek().type === "op" && (peek().value === "*" || peek().value === "/" || peek().value === "%")) {
            const op = eat().value;
            const right = parseUnary();
            if (!right) return null;
            left = { kind: "binary", op, left, right };
        }
        return left;
    };

    const parseUnary = (): ExprNode | null => {
        if (peek().type === "op" && (peek().value === "!" || peek().value === "-" || peek().value === "+")) {
            const op = eat().value;
            const arg = parseUnary();
            return arg ? { kind: "unary", op, arg } : null;
        }
        return parsePrimary();
    };

    const parsePrimary = (): ExprNode | null => {
        const token = peek();
        if (token.type === "num") {
            eat();
            const parsed = Number(token.value);
            return Number.isFinite(parsed) ? { kind: "lit", value: parsed } : null;
        }
        if (token.type === "str") {
            eat();
            return { kind: "lit", value: token.value };
        }
        if (token.type === "punct" && token.value === "(") {
            eat();
            const inner = parseTernary();
            if (!inner || peek().type !== "punct" || peek().value !== ")") return null;
            eat();
            return inner;
        }
        if (token.type === "ident") {
            eat();
            if (token.value === "true") return { kind: "lit", value: true };
            if (token.value === "false") return { kind: "lit", value: false };
            if (token.value === "nil") return { kind: "lit", value: null };
            if (peek().type === "punct" && peek().value === "(") {
                eat();
                const args: ExprNode[] = [];
                if (!(peek().type === "punct" && peek().value === ")")) {
                    while (true) {
                        const arg = parseTernary();
                        if (!arg) return null;
                        args.push(arg);
                        if (peek().type === "punct" && peek().value === ",") {
                            eat();
                            continue;
                        }
                        break;
                    }
                }
                if (peek().type !== "punct" || peek().value !== ")") return null;
                eat();
                if (token.value === "fixed") usage.fixed = true;
                if (token.value === "u" && args[0]?.kind === "lit" && typeof args[0].value === "string") {
                    const key = args[0].value.trim();
                    if (key === "seconds" || key === "duration") usage.seconds = true;
                    if (key === "extra_seconds") usage.extraSeconds = true;
                    if (key === "requests") usage.requests = true;
                    if (key === "resolution") usage.resolution = true;
                    if (key === "image_size") usage.imageSize = true;
                    if (key === "video_input") usage.videoInput = true;
                    if (key === "image_count") usage.imageCount = true;
                }
                return { kind: "call", name: token.value, args };
            }
            if (token.value === "image_count") usage.imageCount = true;
            if (TOKEN_VARS.has(token.value)) usage.tokens = true;
            return { kind: "ident", name: token.value };
        }
        return null;
    };

    const ast = parseTernary();
    const result = ast && peek().type === "eof" ? { ast, usage } : null;
    if (compiledCache.size >= 128) compiledCache.clear();
    compiledCache.set(source, result);
    return result;
}

type EvalEnv = {
    usage: Record<string, ExprValue>;
    vars: Record<string, ExprValue>;
    params: Record<string, unknown>;
    headers: Record<string, string>;
    now: Date;
};

function toExprValue(raw: unknown): ExprValue {
    if (raw === null || raw === undefined) return null;
    if (typeof raw === "number") return Number.isFinite(raw) ? raw : null;
    if (typeof raw === "string" || typeof raw === "boolean") return raw;
    return String(raw);
}

function lookupParamPath(params: Record<string, unknown>, rawPath: string): ExprValue {
    const trimmed = rawPath.trim();
    if (!trimmed) return null;
    if (Object.hasOwn(params, trimmed)) return toExprValue(params[trimmed]);
    const parts = trimmed.split(".");
    let current: unknown = params;
    for (const part of parts) {
        if (!part || current === null || current === undefined || typeof current !== "object") return null;
        if (Array.isArray(current)) {
            const idx = Number(part);
            if (!Number.isInteger(idx) || idx < 0 || idx >= current.length) return null;
            current = current[idx];
        } else {
            const record = current as Record<string, unknown>;
            if (!Object.hasOwn(record, part)) return null;
            current = record[part];
        }
    }
    return toExprValue(current);
}

function getDateFormatter(tz: string): Intl.DateTimeFormat {
    const trimmed = tz.trim();
    const key = trimmed || "UTC";
    const cached = dateFormatterCache.get(key);
    if (cached) return cached;
    let formatter: Intl.DateTimeFormat;
    try {
        formatter = new Intl.DateTimeFormat("en-US", {
            timeZone: key,
            year: "numeric",
            month: "numeric",
            day: "numeric",
            weekday: "short",
            hour: "numeric",
            minute: "numeric",
            hourCycle: "h23",
        });
    } catch {
        formatter = new Intl.DateTimeFormat("en-US", {
            timeZone: "UTC",
            year: "numeric",
            month: "numeric",
            day: "numeric",
            weekday: "short",
            hour: "numeric",
            minute: "numeric",
            hourCycle: "h23",
        });
    }
    if (dateFormatterCache.size >= 64) dateFormatterCache.clear();
    dateFormatterCache.set(key, formatter);
    return formatter;
}

function evalTimePart(fn: "hour" | "minute" | "weekday" | "month" | "day", tz: string, now: Date): number | undefined {
    const parts = getDateFormatter(tz).formatToParts(now);
    const getPart = (type: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === type)?.value || "";
    if (fn === "hour") {
        const val = Number(getPart("hour"));
        return Number.isFinite(val) ? val % 24 : undefined;
    }
    if (fn === "minute") {
        const val = Number(getPart("minute"));
        return Number.isFinite(val) ? val : undefined;
    }
    if (fn === "month") {
        const val = Number(getPart("month"));
        return Number.isFinite(val) ? val : undefined;
    }
    if (fn === "day") {
        const val = Number(getPart("day"));
        return Number.isFinite(val) ? val : undefined;
    }
    const weekday = getPart("weekday");
    return Object.hasOwn(WEEKDAY_MAP, weekday) ? WEEKDAY_MAP[weekday] : undefined;
}

function evalNode(node: ExprNode, env: EvalEnv): ExprValue | undefined {
    switch (node.kind) {
        case "lit":
            return node.value;
        case "ident":
            return Object.hasOwn(env.vars, node.name) ? env.vars[node.name] : undefined;
        case "unary": {
            const value = evalNode(node.arg, env);
            if (node.op === "!") return typeof value === "boolean" ? !value : undefined;
            if (typeof value !== "number") return undefined;
            return node.op === "-" ? -value : value;
        }
        case "ternary": {
            const cond = evalNode(node.cond, env);
            if (typeof cond !== "boolean") return undefined;
            return evalNode(cond ? node.yes : node.no, env);
        }
        case "binary": {
            if (node.op === "&&") {
                const left = evalNode(node.left, env);
                if (typeof left !== "boolean") return undefined;
                if (!left) return false;
                const right = evalNode(node.right, env);
                return typeof right === "boolean" ? right : undefined;
            }
            if (node.op === "||") {
                const left = evalNode(node.left, env);
                if (typeof left !== "boolean") return undefined;
                if (left) return true;
                const right = evalNode(node.right, env);
                return typeof right === "boolean" ? right : undefined;
            }
            const left = evalNode(node.left, env);
            const right = evalNode(node.right, env);
            if (left === undefined || right === undefined) return undefined;
            if (node.op === "==") return left === right;
            if (node.op === "!=") return left !== right;
            if (typeof left === "number" && typeof right === "number") {
                if (node.op === "+") return left + right;
                if (node.op === "-") return left - right;
                if (node.op === "*") return left * right;
                if (node.op === "/") return right === 0 ? undefined : left / right;
                if (node.op === "%") return right === 0 ? undefined : left % right;
                if (node.op === "<") return left < right;
                if (node.op === "<=") return left <= right;
                if (node.op === ">") return left > right;
                if (node.op === ">=") return left >= right;
            }
            if (typeof left === "string" && typeof right === "string") {
                if (node.op === "<") return left < right;
                if (node.op === "<=") return left <= right;
                if (node.op === ">") return left > right;
                if (node.op === ">=") return left >= right;
            }
            return undefined;
        }
        case "call": {
            if (node.name === "tier") return node.args.length >= 2 ? evalNode(node.args[1], env) : undefined;
            if (node.name === "fixed") return node.args.length === 1 ? evalNode(node.args[0], env) : undefined;
            if (node.name === "u") {
                if (node.args.length !== 1) return undefined;
                const key = evalNode(node.args[0], env);
                if (typeof key !== "string") return undefined;
                const trimmed = key.trim();
                return Object.hasOwn(env.usage, trimmed) ? env.usage[trimmed] : null;
            }
            if (node.name === "param") {
                if (node.args.length !== 1) return undefined;
                const path = evalNode(node.args[0], env);
                if (typeof path !== "string") return undefined;
                return lookupParamPath(env.params, path);
            }
            if (node.name === "header") {
                if (node.args.length !== 1) return undefined;
                const key = evalNode(node.args[0], env);
                if (typeof key !== "string") return undefined;
                const normalized = key.trim().toLowerCase();
                return normalized && Object.hasOwn(env.headers, normalized) ? env.headers[normalized] : "";
            }
            if (node.name === "has") {
                if (node.args.length !== 2) return undefined;
                const haystack = evalNode(node.args[0], env);
                const needle = evalNode(node.args[1], env);
                if (haystack === undefined || typeof needle !== "string") return undefined;
                if (haystack === null || needle === "") return false;
                return String(haystack).includes(needle);
            }
            if (node.name === "hour" || node.name === "minute" || node.name === "weekday" || node.name === "month" || node.name === "day") {
                if (node.args.length > 1) return undefined;
                let tz = "";
                if (node.args.length === 1) {
                    const tzArg = evalNode(node.args[0], env);
                    if (typeof tzArg !== "string") return undefined;
                    tz = tzArg;
                }
                return evalTimePart(node.name, tz, env.now);
            }
            const values = node.args.map((arg) => evalNode(arg, env));
            if (values.some((item) => typeof item !== "number")) return undefined;
            const nums = values as number[];
            if (node.name === "min" && nums.length) return Math.min(...nums);
            if (node.name === "max" && nums.length) return Math.max(...nums);
            if (node.name === "abs" && nums.length === 1) return Math.abs(nums[0]);
            if (node.name === "ceil" && nums.length === 1) return Math.ceil(nums[0]);
            if (node.name === "floor" && nums.length === 1) return Math.floor(nums[0]);
            return undefined;
        }
    }
}

function evalNumeric(compiled: CompiledExpr, env: EvalEnv): number | null {
    const value = evalNode(compiled.ast, env);
    return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

export function normalizePricingResolution(raw?: string, candidates?: string[]): string {
    const cleaned = (raw || "").trim().toLowerCase();
    if (!cleaned) return "";
    const normalized = /^\d{3,4}$/.test(cleaned) ? `${cleaned}p` : cleaned;
    if (candidates?.length) {
        const matched = candidates.find((item) => item.trim().toLowerCase() === normalized);
        if (matched) return matched;
    }
    return normalized;
}

function resolveGroupRatio(entry: CiyuanPricingEntry, userGroup?: string, groupRatios?: Record<string, number>, autoGroups?: string[]): number {
    if (!groupRatios) return 1;
    const enabled = entry.enable_groups || [];
    const isGroupAllowed = (group: string) => enabled.includes(group) || enabled.includes("all");
    if (userGroup && userGroup !== "auto" && isGroupAllowed(userGroup)) {
        const direct = groupRatios[userGroup];
        if (typeof direct === "number" && Number.isFinite(direct) && direct >= 0) return direct;
    }
    if (autoGroups?.length) {
        for (const group of autoGroups) {
            if (!group || !isGroupAllowed(group)) continue;
            const ratio = groupRatios[group];
            if (typeof ratio === "number" && Number.isFinite(ratio) && ratio >= 0) return ratio;
        }
    }
    if (userGroup && isGroupAllowed(userGroup)) {
        const direct = groupRatios[userGroup];
        if (typeof direct === "number" && Number.isFinite(direct) && direct >= 0) return direct;
    }
    const candidates = enabled
        .map((group) => groupRatios[group])
        .filter((ratio): ratio is number => typeof ratio === "number" && Number.isFinite(ratio) && ratio >= 0);
    return candidates.length ? Math.min(...candidates) : 1;
}

function isUsableMediaExpr(compiled: CompiledExpr | null): compiled is CompiledExpr {
    if (!compiled) return false;
    if (
        compiled.usage.tokens &&
        !compiled.usage.seconds &&
        !compiled.usage.extraSeconds &&
        !compiled.usage.requests &&
        !compiled.usage.fixed &&
        !compiled.usage.imageCount
    ) {
        return false;
    }
    return true;
}

function normalizeHeadersMap(headers?: Record<string, string>): Record<string, string> {
    if (!headers) return {};
    const out: Record<string, string> = {};
    for (const [key, value] of Object.entries(headers)) {
        const k = key.trim().toLowerCase();
        const v = String(value ?? "").trim();
        if (k && v) out[k] = v;
    }
    return out;
}

function selectPricingExprTarget(
    entry: CiyuanPricingEntry,
    capability: CiyuanCapability | undefined,
    spec: CiyuanModel | undefined,
): { compiled: CompiledExpr; schema?: Record<string, CiyuanPricingUsageField> } | null {
    const variants = entry.billing_plugin_variants;
    const preferPluginVariant =
        capability !== "text" &&
        Boolean(variants?.length) &&
        (capability === "video" || capability === "audio" || capability === "model3d" || spec?.transport === "media-task" || entry.ordinary_pricing === false);

    const findUsableVariant = () => {
        if (!variants?.length || capability === "text") return null;
        const ordered = [...variants].sort((a, b) => (a.plugin_key === "ciyuan-media" ? -1 : b.plugin_key === "ciyuan-media" ? 1 : 0));
        for (const variant of ordered) {
            if (variant.billing_mode === "tiered_expr" && variant.billing_expr?.trim()) {
                const compiled = compileExpr(variant.billing_expr);
                if (isUsableMediaExpr(compiled)) {
                    return { compiled, schema: variant.billing_usage_schema || entry.billing_usage_schema };
                }
            }
        }
        return null;
    };

    if (preferPluginVariant) {
        const matched = findUsableVariant();
        if (matched) return matched;
    }

    if (entry.billing_mode === "tiered_expr" && entry.billing_expr?.trim()) {
        const compiled = compileExpr(entry.billing_expr);
        if (isUsableMediaExpr(compiled)) {
            return { compiled, schema: entry.billing_usage_schema };
        }
    }

    return findUsableVariant();
}

function roundPrice(value: number): number {
    return Number(value.toFixed(6));
}

export function formatRmb(amount: number): string {
    if (!Number.isFinite(amount)) return "";
    const rounded = Number(amount.toFixed(4));
    const text = rounded === 0 ? "0" : rounded.toString();
    return `¥${text}`;
}

export function formatMultiplier(multiplier?: number): string {
    if (!multiplier || !Number.isFinite(multiplier) || multiplier <= 1.001) return "";
    const rounded = Number(multiplier.toFixed(2));
    return `×${rounded}`;
}

export function resolveModelPrice(entry: CiyuanPricingEntry | undefined, context: ModelPriceContext = {}): ResolvedModelPrice | null {
    if (!entry) return null;
    const capability = context.capability ?? context.spec?.capability;
    const groupRatio = resolveGroupRatio(entry, context.userGroup, context.groupRatios, context.autoGroups);
    const hasReferenceVideo = Boolean(context.hasReferenceVideo);

    const exprTarget = selectPricingExprTarget(entry, capability, context.spec);
    if (exprTarget) {
        const { compiled, schema } = exprTarget;
        const unit: ModelPriceUnit = compiled.usage.seconds
            ? "second"
            : compiled.usage.imageCount || capability === "image"
              ? "image"
              : capability === "video"
                ? "clip"
                : "request";

        const schemaResolutions = schema?.resolution?.enum || [];
        const specResolutions = context.spec?.video?.resolutions || [];
        const availableResolutions = schemaResolutions.length ? schemaResolutions : specResolutions;
        const normalizedActive = normalizePricingResolution(context.resolution, availableResolutions);
        const validActive =
            normalizedActive && (!availableResolutions.length || availableResolutions.some((item) => item.trim().toLowerCase() === normalizedActive.toLowerCase()))
                ? normalizedActive
                : "";
        const fallbackResolution = normalizePricingResolution(context.spec?.video?.default_resolution || availableResolutions[0] || "", availableResolutions);
        const activeResolution = validActive || fallbackResolution;

        const schemaImageSizes = (schema?.image_size?.enum || []).map((item) => item.trim().toUpperCase()).filter(Boolean);
        const specImageSizes = (context.spec?.image?.resolutions || [])
            .map((item) => item.trim().toUpperCase())
            .filter((item) => Boolean(item) && item !== "AUTO");
        const candidateImageSizes = specImageSizes.length ? specImageSizes : schemaImageSizes;
        const availableImageSizes = schemaImageSizes.length ? schemaImageSizes : specImageSizes;
        const normalizedHeaders = normalizeHeadersMap(context.headers);
        const requestParams = context.params ?? {};
        const rawImageSize = (context.resolution || (typeof requestParams.image_size === "string" ? requestParams.image_size : "")).trim().toUpperCase();
        const validImageSize =
            rawImageSize && rawImageSize !== "AUTO" && (!candidateImageSizes.length || candidateImageSizes.includes(rawImageSize))
                ? rawImageSize
                : "";
        const activeImageSize = validImageSize || candidateImageSizes[0] || availableImageSizes[0] || "";
        const evalNow = context.now ?? new Date();

        const evaluateAt = (resolution: string, videoInput: boolean, seconds = 1, count = 1, imageSize = activeImageSize): number | null => {
            const raw = evalNumeric(compiled, {
                usage: {
                    seconds,
                    duration: seconds,
                    extra_seconds: Math.max(0, seconds - 10),
                    image_count: count,
                    requests: 1,
                    resolution: resolution || null,
                    image_size: imageSize || null,
                    video_input: videoInput,
                    char_tier: context.charTier || "1-200",
                    quality: context.quality || context.spec?.model3d?.default_quality || "medium",
                    texture: context.texture || context.spec?.model3d?.default_texture || "standard",
                    has_image: Boolean(context.hasImage),
                    max_mode: false,
                },
                vars: {
                    image_count: count,
                },
                params: requestParams,
                headers: normalizedHeaders,
                now: evalNow,
            });
            return raw === null ? null : roundPrice(raw * groupRatio);
        };

        const useVideoResolutionRange = compiled.usage.resolution && context.allowResolutionRange && availableResolutions.length > 1;
        const useImageSizeRange = compiled.usage.imageSize && context.allowResolutionRange && candidateImageSizes.length > 1;
        if (useVideoResolutionRange || useImageSizeRange) {
            const prices = useVideoResolutionRange
                ? availableResolutions.map((res) => evaluateAt(res, hasReferenceVideo))
                : candidateImageSizes.map((imgSize) => evaluateAt(activeResolution, hasReferenceVideo, 1, 1, imgSize));
            const validPrices = prices.filter((price): price is number => price !== null);
            if (!validPrices.length) return null;
            const basePrices = useVideoResolutionRange
                ? availableResolutions
                      .map((res) => evaluateAt(res, false))
                      .filter((price): price is number => price !== null)
                : validPrices;
            const minUnitPrice = Math.min(...validPrices);
            const maxUnitPrice = Math.max(...validPrices);
            const baseMin = basePrices.length ? Math.min(...basePrices) : minUnitPrice;
            const videoInputSurcharge = hasReferenceVideo && compiled.usage.videoInput && minUnitPrice > baseMin + 1e-9;
            const videoInputMultiplier = videoInputSurcharge && baseMin > 0 ? roundPrice(minUnitPrice / baseMin) : undefined;
            return {
                unit,
                unitPrice: minUnitPrice,
                minUnitPrice,
                maxUnitPrice,
                isRange: Math.abs(maxUnitPrice - minUnitPrice) > 1e-9,
                videoInputSurcharge,
                videoInputMultiplier,
            };
        }

        const unitPrice = evaluateAt(activeResolution, hasReferenceVideo);
        if (unitPrice === null) return null;
        const baseUnitPrice = compiled.usage.videoInput ? evaluateAt(activeResolution, false) : unitPrice;
        const videoInputSurcharge = Boolean(hasReferenceVideo && compiled.usage.videoInput && baseUnitPrice !== null && unitPrice > baseUnitPrice + 1e-9);
        const videoInputMultiplier = videoInputSurcharge && baseUnitPrice && baseUnitPrice > 0 ? roundPrice(unitPrice / baseUnitPrice) : undefined;

        let totalPrice: number | undefined;
        let hasBaseFee = false;
        if (unit === "second") {
            const zeroSecondsPrice = evaluateAt(activeResolution, hasReferenceVideo, 0, 1);
            hasBaseFee = Boolean(zeroSecondsPrice !== null && zeroSecondsPrice > 1e-9);
            if (typeof context.seconds === "number" && Number.isFinite(context.seconds) && context.seconds > 0) {
                const exactTotal = evaluateAt(activeResolution, hasReferenceVideo, context.seconds, 1);
                if (exactTotal !== null) totalPrice = exactTotal;
            }
        } else if (unit === "image") {
            const imageCount = typeof context.count === "number" && Number.isFinite(context.count) && context.count > 0 ? Math.floor(context.count) : 1;
            const exactTotal = compiled.usage.imageCount ? evaluateAt(activeResolution, hasReferenceVideo, 1, imageCount) : roundPrice(unitPrice * imageCount);
            if (exactTotal !== null) totalPrice = exactTotal;
        } else if (compiled.usage.extraSeconds && typeof context.seconds === "number" && Number.isFinite(context.seconds) && context.seconds > 0) {
            const exactTotal = evaluateAt(activeResolution, hasReferenceVideo, context.seconds, 1);
            totalPrice = exactTotal ?? unitPrice;
        } else {
            totalPrice = unitPrice;
        }

        return {
            unit,
            unitPrice,
            minUnitPrice: unitPrice,
            maxUnitPrice: unitPrice,
            isRange: false,
            videoInputSurcharge,
            videoInputMultiplier,
            totalPrice,
            resolution: compiled.usage.imageSize ? activeImageSize || undefined : compiled.usage.resolution ? activeResolution || undefined : undefined,
            ...(hasBaseFee ? { hasBaseFee: true } : {}),
        };
    }

    if (entry.quota_type === 1 && typeof entry.model_price === "number" && Number.isFinite(entry.model_price) && entry.model_price >= 0) {
        const unit: ModelPriceUnit = capability === "image" ? "image" : capability === "video" ? "clip" : "request";
        const unitPrice = roundPrice(entry.model_price * groupRatio);
        const count = unit === "image" && typeof context.count === "number" && context.count > 0 ? Math.floor(context.count) : 1;
        return {
            unit,
            unitPrice,
            minUnitPrice: unitPrice,
            maxUnitPrice: unitPrice,
            isRange: false,
            videoInputSurcharge: false,
            totalPrice: roundPrice(unitPrice * count),
        };
    }

    return null;
}

export function formatModelUnitPrice(price: ResolvedModelPrice, unitLabels: Record<ModelPriceUnit, string>): string {
    const suffix = unitLabels[price.unit];
    if (price.isRange) {
        return `${formatRmb(price.minUnitPrice)}~${formatRmb(price.maxUnitPrice).replace(/^¥/, "")}/${suffix}`;
    }
    return `${formatRmb(price.unitPrice)}/${suffix}`;
}
