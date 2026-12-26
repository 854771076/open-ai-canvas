import localforage from "localforage";
import { getActiveUserScope, scopedStorageKey } from "@/lib/user-scope";

const store = localforage.createInstance({ name: "yingce", storeName: "canvas_cut_files" });

/** 本机原始文件按登录用户隔离；画布草稿仅引用资源，大文件不进入节点 JSON。 */
export async function readCanvasCutBlob(key: string, assetId: string) {
    return store.getItem<Blob>(scopedStorageKey(`${key}:${assetId}`, getActiveUserScope()));
}
export async function writeCanvasCutBlob(key: string, assetId: string, blob: Blob) {
    await store.setItem(scopedStorageKey(`${key}:${assetId}`, getActiveUserScope()), blob);
}
export async function removeCanvasCutBlob(key: string, assetId: string) {
    await store.removeItem(scopedStorageKey(`${key}:${assetId}`, getActiveUserScope()));
}
