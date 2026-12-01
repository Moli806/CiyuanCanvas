import assert from "node:assert/strict";
import test from "node:test";
import { isSameOriginUrl, resolveCiyuanRequestTarget } from "../../src/ciyuan/session.ts";

test("resolveCiyuanRequestTarget distinguishes same-origin and cross-origin in non-browser environment", () => {
    const localTarget = resolveCiyuanRequestTarget("/api/canvas/bootstrap");
    assert.equal(localTarget.sameOrigin, true);
    assert.equal(isSameOriginUrl("/api/canvas/bootstrap"), true);

    const externalTarget = resolveCiyuanRequestTarget("https://evil.com/api");
    assert.equal(externalTarget.sameOrigin, false);
    assert.equal(isSameOriginUrl("https://evil.com/api"), false);
});

test("resolveCiyuanRequestTarget rejects unsafe URL schemes, backslashes, and leading whitespace", () => {
    assert.throws(() => resolveCiyuanRequestTarget("javascript:alert(1)"), /Invalid request URL/);
    assert.throws(() => resolveCiyuanRequestTarget("/api\\evil"), /Invalid request URL/);
    assert.throws(() => resolveCiyuanRequestTarget(" /api/canvas/bootstrap"), /Invalid request URL/);
});
