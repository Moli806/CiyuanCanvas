import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(here, "..");
const webDir = resolve(rootDir, "apps/web");
const tscBin = resolve(webDir, "node_modules/.bin/tsc");
const baselinePath = resolve(here, "typecheck-baseline.txt");

/** 折叠单引号内含 `{` / `|` 或超长的匿名类型展开，消除 TS 内部属性遍历顺序导致的跨运行抖动。 */
function normalizeDiagnosticMessage(message) {
    return message.replace(/'([^']*)'/g, (full, inner) => {
        if (inner.includes("{") || inner.includes("|") || inner.length > 48) return "'<type>'";
        return full;
    });
}

const result = spawnSync(tscBin, ["--noEmit", "--pretty", "false"], {
    cwd: webDir,
    encoding: "utf8",
    maxBuffer: 10 * 1024 * 1024,
});

if (result.error) {
    console.error("[typecheck-guard] 无法启动 tsc:", result.error);
    process.exit(1);
}

const combinedOutput = `${result.stdout || ""}\n${result.stderr || ""}`;
const actual = [];
for (const line of combinedOutput.split(/\r?\n/)) {
    const match = line.match(/^(.+?)(?::(\d+):(\d+)\s+-|\((\d+),(\d+)\):)\s+error\s+(TS\d+):\s+(.+)$/);
    if (!match) continue;
    const normalizedFile = match[1].replace(/\\/g, "/").replace(/^(?:\.\.\/)+/, "");
    actual.push(`${normalizedFile}:${match[6]}:${normalizeDiagnosticMessage(match[7])}`);
}

const baselineLines = readFileSync(baselinePath, "utf8")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

const baselineCounts = new Map();
for (const sig of baselineLines) {
    baselineCounts.set(sig, (baselineCounts.get(sig) || 0) + 1);
}

const actualCounts = new Map();
for (const sig of actual) {
    actualCounts.set(sig, (actualCounts.get(sig) || 0) + 1);
}

const regressions = [];
for (const [sig, count] of actualCounts) {
    const baseCount = baselineCounts.get(sig) || 0;
    if (count > baseCount) {
        regressions.push({ sig, delta: count - baseCount });
    }
}

if (result.status !== 0 && actual.length === 0) {
    console.error("[typecheck-guard] tsc 执行失败但未解析出诊断信息:");
    console.error(combinedOutput);
    process.exit(1);
}

if (regressions.length > 0) {
    console.error(`[typecheck-guard] 检测到新增 TypeScript 错误签名（共 ${regressions.length} 种）:`);
    for (const item of regressions) {
        console.error(`  + (${item.delta}x) ${item.sig}`);
    }
    process.exit(1);
}

console.log(`[typecheck-guard] 通过：当前 ${actual.length} 处错误均在基线内（基线 ${baselineLines.length} 处），无新增错误。`);
