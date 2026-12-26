import { CachedResourceImage } from "@/components/cached-resource-image";

export function formatClock(ms: number) {
    const seconds = Math.max(0, ms / 1000);
    return `${Math.floor(seconds / 60)}:${(seconds % 60).toFixed(1).padStart(4, "0")}`;
}
export function MediaThumb({ resourceId, alt = "", ...props }: { resourceId: string; alt?: string; className?: string }) {
    return <CachedResourceImage storageKey={`resource:${resourceId}`} variant="original" alt={alt} {...props} />;
}
