import { useEffect, useRef, type RefObject } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import type { Camera } from "three";
import type { PrevisOrbitControls } from "./previs-viewport";
import { advancePrevisFreeView, PREVIS_NAVIGATION_KEYS } from "@/lib/canvas/previs/previs-free-navigation";

export function usePrevisFreeNavigation(enabled: boolean, camera: Camera, controls: RefObject<PrevisOrbitControls | null>, speed: number) {
    const { gl, invalidate } = useThree();
    const pressed = useRef(new Set<string>());
    useEffect(() => {
        if (!enabled) return;
        const canvas = gl.domElement;
        const previousTabIndex = canvas.getAttribute("tabindex");
        canvas.tabIndex = 0;
        canvas.focus({ preventScroll: true });
        const clear = () => pressed.current.clear();
        const focusCanvas = () => canvas.focus({ preventScroll: true });
        const onFocus = () => {
            if (document.activeElement !== canvas) clear();
        };
        const down = (event: KeyboardEvent) => {
            if (document.activeElement !== canvas || event.isComposing || event.ctrlKey || event.metaKey || event.altKey || !PREVIS_NAVIGATION_KEYS.has(event.code)) return;
            if (event.repeat && !pressed.current.has(event.code)) return;
            pressed.current.add(event.code);
            invalidate();
            event.preventDefault();
            event.stopImmediatePropagation();
        };
        const up = (event: KeyboardEvent) => pressed.current.delete(event.code);
        canvas.addEventListener("pointerdown", focusCanvas);
        canvas.addEventListener("webglcontextlost", clear);
        window.addEventListener("keydown", down, true);
        window.addEventListener("keyup", up, true);
        window.addEventListener("blur", clear);
        document.addEventListener("visibilitychange", clear);
        document.addEventListener("focusin", onFocus);
        return () => {
            clear();
            if (previousTabIndex === null) canvas.removeAttribute("tabindex");
            else canvas.setAttribute("tabindex", previousTabIndex);
            canvas.removeEventListener("pointerdown", focusCanvas);
            canvas.removeEventListener("webglcontextlost", clear);
            window.removeEventListener("keydown", down, true);
            window.removeEventListener("keyup", up, true);
            window.removeEventListener("blur", clear);
            document.removeEventListener("visibilitychange", clear);
            document.removeEventListener("focusin", onFocus);
        };
    }, [enabled, gl, invalidate]);
    useFrame((_, delta) => {
        if (enabled && pressed.current.size && controls.current) {
            advancePrevisFreeView(camera, controls.current.target, pressed.current, delta, speed);
            // 主视口按需绘制：只有持续按键时续帧，松键后恢复空闲。
            invalidate();
        }
    });
}
