import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const workbenchSrc = path.resolve(here, "../../src");

test("retention helper and UI enforce 1-2 day maximum and 16px top-bar notice", () => {
    const storageDialogSource = readFileSync(path.join(workbenchSrc, "ciyuan/canvas-storage-dialog.tsx"), "utf8");
    const noticeSource = readFileSync(path.join(workbenchSrc, "ciyuan/local-data-notice.tsx"), "utf8");
    const topBarSource = readFileSync(path.join(workbenchSrc, "components/layout/app-top-bar.tsx"), "utf8");

    assert.match(storageDialogSource, /export const RETENTION_OPTIONS = \[1, 2\];/);
    assert.match(storageDialogSource, /clampRetentionDays\(storage\?\.retention_days\)/);
    assert.match(storageDialogSource, /最长 2 天/);
    assert.doesNotMatch(storageDialogSource, /30 天/);

    assert.match(noticeSource, /text-base font-semibold/);
    assert.match(noticeSource, /bg-amber-50\/90/);
    assert.match(
        noticeSource,
        /参考素材与生成素材保存在服务器，按设置最大保留 2 天（账户菜单「存储与保留」可调整，最多 2 天）；画布项目同步保存在服务器，本机缓存可随时清理。/,
    );
    assert.doesNotMatch(noticeSource, /className="truncate"/);
    assert.doesNotMatch(noticeSource, /30 天/);

    assert.match(topBarSource, /min-h-12/);
    assert.doesNotMatch(topBarSource, /truncate text-xs/);
});
