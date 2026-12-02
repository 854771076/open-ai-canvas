import type { PrevisMarker, PrevisSketchPath } from "@/types/previs";
import type { Project, Vec3 } from "./model.ts";
import { simplifyFreehand, timeFreehand } from "./editor/freehand-path.ts";

/** 空间调度参考不是实体运动轨道；仅显式应用时才复制成对象路径。 */
export interface Blocking {
    markers: PrevisMarker[];
    paths: PrevisSketchPath[];
}
export type BlockingSelection = { kind: "marker" | "path"; id: string };
export type BlockingEdit =
    | { type: "marker_add"; position: Vec3 }
    | { type: "path_add"; points: Vec3[] }
    | { type: "marker_update"; id: string; label?: string; position?: Vec3 }
    | { type: "path_update"; id: string; label?: string; points?: Vec3[] }
    | { type: "marker_remove" | "path_remove"; id: string }
    | { type: "path_apply"; id: string; entityId: string; duration: number };

export const validBlockingPoint = (value: unknown): value is Vec3 => Array.isArray(value) && value.length === 3 && value.every((n) => typeof n === "number" && Number.isFinite(n) && Math.abs(n) <= 100000);
export function assertBlocking(value: unknown, entityIds: string[] = []): asserts value is Blocking | undefined {
    if (value === undefined) return;
    const data = value as Blocking;
    if (!data || Object.keys(data).some((key) => !["markers", "paths"].includes(key)) || !Array.isArray(data.markers) || !Array.isArray(data.paths) || data.markers.length > 64 || data.paths.length > 32) throw Error("空间标记最多64个，参考轨迹最多32条");
    const ids = new Set(entityIds);
    for (const [items, marker] of [
        [data.markers, true],
        [data.paths, false],
    ] as const) {
        const labels = new Set<string>();
        for (const item of items) {
            if (!item || typeof item.id !== "string" || !/^[\p{L}\p{N}_:.-]{1,80}$/u.test(item.id) || ids.has(item.id)) throw Error("空间标记或参考轨迹的标识重复或无效");
            ids.add(item.id);
            if (typeof item.label !== "string" || !item.label.trim() || item.label !== item.label.trim() || /\p{Cc}/u.test(item.label) || [...item.label].length > (marker ? 8 : 16) || labels.has(item.label.toLowerCase()))
                throw Error("参考标签须唯一；标记最多8字，轨迹最多16字");
            labels.add(item.label.toLowerCase());
            if (marker) {
                if (Object.keys(item).some((key) => !["id", "label", "position"].includes(key)) || !validBlockingPoint((item as PrevisMarker).position)) throw Error("空间标记坐标无效");
            } else {
                const points = (item as PrevisSketchPath).points;
                if (Object.keys(item).some((key) => !["id", "label", "points"].includes(key)) || !Array.isArray(points) || points.length < 2 || points.length > 64 || !points.every(validBlockingPoint)) throw Error("参考轨迹需要2至64个有效坐标点");
            }
        }
    }
}

export function editBlocking(project: Project, edit: BlockingEdit): BlockingSelection | null {
    const data: Blocking = structuredClone(project.blocking ?? { markers: [], paths: [] });
    let selection: BlockingSelection | null = null;
    if (edit.type === "path_apply") {
        const path = data.paths.find((item) => item.id === edit.id);
        const target = project.entities.find((item) => item.id === edit.entityId);
        if (!path || !target || target.locked || target.handBinding || target.light || !["actor", "prop", "camera"].includes(target.kind) || (target.camera && target.camera.mode !== "free")) throw Error("请选择可独立移动且未锁定的角色、道具或自由机位");
        if (!Number.isFinite(edit.duration) || edit.duration < 1 / project.fps || edit.duration > project.duration) throw Error("运动时长需在一帧与当前戏段时长之间");
        target.path = { smooth: false, points: timeFreehand(path.points, 0, edit.duration) };
        if (target.kind === "actor") target.face = "path";
        return { kind: "path", id: path.id };
    }
    if (edit.type === "marker_add") {
        const labels = new Set(data.markers.map((item) => item.label.toLowerCase()));
        let index = 0;
        while (labels.has((index < 26 ? String.fromCharCode(65 + index) : `M${index + 1}`).toLowerCase())) index++;
        const marker = { id: crypto.randomUUID(), label: index < 26 ? String.fromCharCode(65 + index) : `M${index + 1}`, position: [...edit.position] as Vec3 };
        data.markers.push(marker);
        selection = { kind: "marker", id: marker.id };
    } else if (edit.type === "path_add") {
        let points = simplifyFreehand(edit.points),
            tolerance = 0.02;
        while (points.length > 64) {
            tolerance *= 2;
            points = simplifyFreehand(edit.points, tolerance);
        }
        let index = 1;
        while (data.paths.some((item) => item.label === `路径${index}`)) index++;
        const path = { id: crypto.randomUUID(), label: `路径${index}`, points };
        data.paths.push(path);
        selection = { kind: "path", id: path.id };
    } else if (edit.type === "marker_update") {
        const marker = data.markers.find((item) => item.id === edit.id);
        if (!marker) throw Error("空间标记已不存在");
        if (edit.label !== undefined) marker.label = edit.label.trim();
        if (edit.position) marker.position = [...edit.position];
        selection = { kind: "marker", id: marker.id };
    } else if (edit.type === "path_update") {
        const path = data.paths.find((item) => item.id === edit.id);
        if (!path) throw Error("参考轨迹已不存在");
        if (edit.label !== undefined) path.label = edit.label.trim();
        if (edit.points) path.points = edit.points.map((point) => [...point]);
        selection = { kind: "path", id: path.id };
    } else {
        if (edit.type === "marker_remove") {
            if (!data.markers.some((item) => item.id === edit.id)) throw Error("空间标记已不存在");
            data.markers = data.markers.filter((item) => item.id !== edit.id);
        } else {
            if (!data.paths.some((item) => item.id === edit.id)) throw Error("参考轨迹已不存在");
            data.paths = data.paths.filter((item) => item.id !== edit.id);
        }
    }
    assertBlocking(
        data,
        project.entities.map((item) => item.id),
    );
    project.blocking = data;
    return selection;
}
