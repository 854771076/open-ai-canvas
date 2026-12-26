import { useEffect, useState } from "react";
import { cutAssetUrl } from "@/lib/canvas-clip/media";
import type { CutAsset } from "@/lib/cut/cut-document";

export function useCutAssetSource(asset: CutAsset | undefined, key: string) {
    const [source, setSource] = useState({ assetId: "", url: "", error: "" });
    useEffect(() => {
        const controller = new AbortController();
        let release: (() => void) | undefined;
        if (!asset) return;
        void cutAssetUrl(asset, key)
            .then((resolved) => {
                if (controller.signal.aborted) {
                    resolved.release();
                    return;
                }
                release = resolved.release;
                setSource({ assetId: asset.id, url: resolved.url, error: "" });
            })
            .catch(() => {
                if (!controller.signal.aborted) setSource({ assetId: asset.id, url: "", error: "素材暂时无法读取，请检查素材是否仍在当前账号的画布中" });
            });
        return () => {
            controller.abort();
            release?.();
        };
    }, [asset?.id, asset?.resourceId, asset?.storageKey, key]);
    return source.assetId === (asset?.id ?? "") ? source : { assetId: asset?.id ?? "", url: "", error: "" };
}

export function formatCutTime(milliseconds: number) {
    const ms = Math.max(0, Math.round(milliseconds));
    const minutes = Math.floor(ms / 60000);
    const seconds = Math.floor((ms % 60000) / 1000);
    return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}.${String(ms % 1000).padStart(3, "0")}`;
}
