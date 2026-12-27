import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { CUT_GRADE_PRESETS, NEUTRAL_CUT_GRADE, cutGradePreviewStyle } from "../src/lib/cut/cut-grade";
import { CUT_TRANSITION_PRESETS } from "../src/lib/cut/cut-transition";

const deskSource = readFileSync(new URL("../src/components/canvas/cut/canvas-cut-desk.tsx", import.meta.url), "utf8");
const deskCss = readFileSync(new URL("../src/components/canvas/cut/canvas-cut-desk.css", import.meta.url), "utf8");

describe("cut preset covers", () => {
    test("official grade and transition cards never request absent reference images", () => {
        expect(deskSource).not.toContain("/cut/reference/");
        expect(CUT_GRADE_PRESETS.length).toBe(29);
        expect(CUT_GRADE_PRESETS.every((preset) => !("image" in preset))).toBe(true);
        expect(CUT_TRANSITION_PRESETS.map((preset) => preset.kind)).toEqual(["dissolve", "fadeblack", "fadewhite", "push", "wipeleft", "wiperight"]);
        expect(deskSource).toContain("data-kind={preset.kind}");
    });

    test("grade cover uses the current sample frame with the preset filter", () => {
        const style = cutGradePreviewStyle(NEUTRAL_CUT_GRADE, "blob:current-frame");
        expect(style.filter).toBeTruthy();
        expect(style.backgroundImage).toBe('url("blob:current-frame")');
        expect(style.backgroundSize).toBe("cover");
        const fallback = cutGradePreviewStyle(NEUTRAL_CUT_GRADE);
        expect(fallback.filter).toBeTruthy();
        expect("backgroundImage" in fallback).toBe(false);
    });

    test("grade and transition swatches retain visible CSS gradient fallbacks", () => {
        expect(deskCss).toMatch(/\.canvas-cut-grade-swatch\s*\{[^}]*background:\s*linear-gradient/s);
        expect(deskCss).toMatch(/\.canvas-cut-transition-thumb\s*\{[^}]*background:\s*linear-gradient/s);
        for (const kind of ["fadeblack", "fadewhite", "push", "wipeleft", "wiperight"]) {
            expect(deskCss).toMatch(new RegExp(`\\.canvas-cut-transition-thumb\\[data-kind="${kind}"\\]\\s*\\{[^}]*background:\\s*linear-gradient`, "s"));
        }
    });
});
