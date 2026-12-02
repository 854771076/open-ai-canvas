import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** 会话文件保留在忽略的本地目录；CI 可显式注入，不依赖某台开发机的固定位置。 */
export function directorStorageStatePath() {
    return resolve(process.env.DIRECTOR_STORAGE_STATE || fileURLToPath(new URL("../../.local/project-workbench-debug/director-product-browser.json", import.meta.url)));
}

/** 在启动 Chrome 之前校验，错误消息不回显可能包含 Cookie 的文件正文。 */
export function requireDirectorStorageState(path = directorStorageStatePath()) {
    try {
        const state = JSON.parse(readFileSync(path, "utf8"));
        if (!state || !Array.isArray(state.cookies) || !Array.isArray(state.origins)) throw Error("invalid state");
    } catch {
        throw Error(
            "导演验收登录状态缺失或格式无效：请先在隔离本地服务运行 bun run test:director:product 准备会话；已有账号通过 DIRECTOR_TEST_USERNAME / DIRECTOR_TEST_PASSWORD 登录。可用 DIRECTOR_STORAGE_STATE 指定会话文件，所有脚本应使用相同的 DIRECTOR_PRODUCT_ORIGIN。",
        );
    }
    return path;
}
