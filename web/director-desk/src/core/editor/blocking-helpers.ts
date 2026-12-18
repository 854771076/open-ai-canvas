import { BufferGeometry, CanvasTexture, Group, Line, LineDashedMaterial, Mesh, MeshBasicMaterial, Raycaster, RingGeometry, SphereGeometry, Sprite, SpriteMaterial, Vector3 } from "three";
import type { Blocking, BlockingSelection } from "../blocking.ts";
import { disposeTree } from "../assets/dispose.ts";

/** 调度参考全部使用编辑层，不能被节目摄影机或控制通道捕捉。 */
export class BlockingHelpers {
    readonly root = new Group();
    private key = "";
    private textures: CanvasTexture[] = [];
    configure(blocking: Blocking | undefined) {
        const key = JSON.stringify(blocking) ?? "";
        if (key === this.key) return;
        this.clear();
        this.key = key;
        if (!blocking) return;
        const label = (text: string, selection: BlockingSelection, position: number[]) => {
            if (typeof document === "undefined") return;
            const canvas = document.createElement("canvas");
            canvas.width = 256;
            canvas.height = 64;
            const context = canvas.getContext("2d");
            if (!context) return;
            context.fillStyle = "#1d2026";
            context.fillRect(0, 0, 256, 64);
            context.fillStyle = "#ffffff";
            context.font = "bold 30px sans-serif";
            context.textAlign = "center";
            context.textBaseline = "middle";
            context.fillText(text, 128, 32, 244);
            const texture = new CanvasTexture(canvas);
            this.textures.push(texture);
            const sprite = new Sprite(new SpriteMaterial({ map: texture, depthTest: false, toneMapped: false }));
            sprite.position.fromArray(position);
            sprite.scale.set(1.6, 0.4, 1);
            sprite.renderOrder = 6;
            sprite.userData.blockingSelection = selection;
            this.root.add(sprite);
        };
        for (const marker of blocking.markers) {
            const group = new Group();
            group.position.fromArray(marker.position);
            group.userData.blockingSelection = { kind: "marker", id: marker.id };
            const ring = new Mesh(new RingGeometry(0.22, 0.3, 24), new MeshBasicMaterial({ color: "#ff8c42", depthTest: false }));
            ring.rotation.x = -Math.PI / 2;
            ring.position.y = 0.025;
            const dot = new Mesh(new SphereGeometry(0.09, 12, 8), new MeshBasicMaterial({ color: "#ff8c42", depthTest: false }));
            dot.position.y = 0.7;
            group.add(ring, dot);
            this.root.add(group);
            label(marker.label, { kind: "marker", id: marker.id }, [marker.position[0], marker.position[1] + 1.05, marker.position[2]]);
        }
        for (const path of blocking.paths) {
            const geometry = new BufferGeometry().setFromPoints(path.points.map((point) => new Vector3(point[0], point[1] + 0.035, point[2])));
            const line = new Line(geometry, new LineDashedMaterial({ color: "#4de1c0", dashSize: 0.18, gapSize: 0.1, depthTest: false }));
            line.computeLineDistances();
            line.userData.blockingSelection = { kind: "path", id: path.id };
            line.renderOrder = 4;
            this.root.add(line);
            const start = path.points[0];
            label(path.label, { kind: "path", id: path.id }, [start[0], start[1] + 0.45, start[2]]);
        }
        this.root.traverse((node) => node.layers.set(1));
    }
    pick(ray: Raycaster): BlockingSelection | null {
        const threshold = ray.params.Line.threshold;
        ray.params.Line.threshold = 0.12;
        let hits: ReturnType<Raycaster["intersectObjects"]>;
        try {
            hits = ray.intersectObjects(this.root.children, true);
        } finally {
            ray.params.Line.threshold = threshold;
        }
        for (const hit of hits) {
            let node = hit.object;
            while (node && node !== this.root) {
                if (node.userData.blockingSelection) return node.userData.blockingSelection as BlockingSelection;
                node = node.parent!;
            }
        }
        return null;
    }
    clear() {
        this.textures.forEach((texture) => texture.dispose());
        this.textures = [];
        while (this.root.children.length) disposeTree(this.root.children[0]);
        this.key = "";
    }
}
