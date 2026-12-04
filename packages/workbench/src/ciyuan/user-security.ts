import type { CiyuanUser } from "./catalog";

export type UserRealNameSummary = {
    verified: boolean;
    type: "company" | "person" | "";
    label: "已企业实名" | "已个人实名" | "未实名";
    maskedName: string;
    companyName: string;
};

export function resolveUserRealNameSummary(
    user?: Pick<CiyuanUser, "real_name_verified" | "real_name_type" | "real_name_masked" | "company_name"> | null,
): UserRealNameSummary {
    const verified = Boolean(user?.real_name_verified);
    if (!verified) {
        return {
            verified: false,
            type: "",
            label: "未实名",
            maskedName: "",
            companyName: "",
        };
    }

    const type = user?.real_name_type === "company" ? "company" : "person";
    return {
        verified: true,
        type,
        label: type === "company" ? "已企业实名" : "已个人实名",
        maskedName: user?.real_name_masked?.trim() ?? "",
        companyName: type === "company" ? (user?.company_name?.trim() ?? "") : "",
    };
}

export function buildSecurityCenterUrl(returnTo: string, focus?: "realname"): string {
    const params = new URLSearchParams();
    if (focus === "realname") {
        params.set("focus", "realname");
    }
    params.set("return_to", returnTo || "/canvas");
    return `/security?${params.toString()}`;
}
