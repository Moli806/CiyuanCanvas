import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { buildSecurityCenterUrl, resolveUserRealNameSummary } from "../../src/ciyuan/user-security.ts";

test("buildSecurityCenterUrl omits focus=realname unless requested and encodes return_to", () => {
    const returnTo = "/canvas/project/abc?tab=nodes&v=1";
    assert.equal(
        buildSecurityCenterUrl(returnTo),
        "/security?return_to=%2Fcanvas%2Fproject%2Fabc%3Ftab%3Dnodes%26v%3D1",
    );
    assert.equal(
        buildSecurityCenterUrl(returnTo, "realname"),
        "/security?focus=realname&return_to=%2Fcanvas%2Fproject%2Fabc%3Ftab%3Dnodes%26v%3D1",
    );
    assert.equal(buildSecurityCenterUrl(""), "/security?return_to=%2Fcanvas");
});

test("resolveUserRealNameSummary formats unverified, personal, and company verification states", () => {
    assert.deepEqual(resolveUserRealNameSummary(null), {
        verified: false,
        type: "",
        label: "未实名",
        maskedName: "",
        companyName: "",
    });

    assert.deepEqual(
        resolveUserRealNameSummary({
            real_name_verified: false,
            real_name_type: "company",
            real_name_masked: "*三",
            company_name: "词元科技有限公司",
        }),
        {
            verified: false,
            type: "",
            label: "未实名",
            maskedName: "",
            companyName: "",
        },
    );

    assert.deepEqual(
        resolveUserRealNameSummary({
            real_name_verified: true,
            real_name_type: "person",
            real_name_masked: " *三 ",
            company_name: "不应展示的企业名",
        }),
        {
            verified: true,
            type: "person",
            label: "已个人实名",
            maskedName: "*三",
            companyName: "",
        },
    );

    assert.deepEqual(
        resolveUserRealNameSummary({
            real_name_verified: true,
            real_name_type: "company",
            real_name_masked: "*四",
            company_name: " 杭州词元科技有限公司 ",
        }),
        {
            verified: true,
            type: "company",
            label: "已企业实名",
            maskedName: "*四",
            companyName: "杭州词元科技有限公司",
        },
    );
});

test("CiyuanUserActions uses native anchor links for security center and real-name badge", () => {
    const source = readFileSync(new URL("../../src/ciyuan/user-actions.tsx", import.meta.url), "utf8");
    assert.match(source, /<a\s+href=\{realNameHref\}/);
    assert.match(source, /<DropdownMenu\.Item\s+asChild\s+className=\{menuItemClass\}>\s*<a\s+href=\{securityHref\}>/);
    assert.match(source, /\{realName\.companyName\s*\?/);
});
