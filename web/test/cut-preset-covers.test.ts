import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { CUT_GRADE_PRESETS } from "../src/lib/cut/cut-grade";
import { CUT_TRANSITION_PRESETS } from "../src/lib/cut/cut-transition";

const publicDir = fileURLToPath(new URL("../public", import.meta.url));
const deskSource = readFileSync(new URL("../src/components/canvas/cut/canvas-cut-desk.tsx", import.meta.url), "utf8");

function publicAssetSize(urlPath: string) {
    const file = join(publicDir, urlPath.replace(/^\//, ""));
    return existsSync(file) ? statSync(file).size : 0;
}

describe("cut preset covers", () => {
    test("official grade presets ship their reference thumbnails", () => {
        const imagePresets = CUT_GRADE_PRESETS.filter((preset) => preset.image);
        expect(imagePresets).toHaveLength(28);
        for (const preset of imagePresets) {
            expect(preset.image?.startsWith("/cut/reference/grades/")).toBe(true);
            expect(publicAssetSize(preset.image!)).toBeGreaterThan(0);
        }
    });

    test("transition presets ship their reference thumbnails and the desk renders them", () => {
        expect(CUT_TRANSITION_PRESETS.map((preset) => preset.kind)).toEqual(["dissolve", "fadeblack", "fadewhite", "push", "wipeleft", "wiperight"]);
        for (const preset of CUT_TRANSITION_PRESETS) {
            expect(publicAssetSize(`/cut/reference/transitions/${preset.kind}.jpg`)).toBeGreaterThan(0);
        }
        expect(deskSource).toContain("/cut/reference/transitions/${preset.kind}.jpg");
    });
});
