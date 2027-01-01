import { useEffect, useRef, type CSSProperties, type RefObject } from "react";
import { cutLutToRgba, type CutLut } from "@/lib/cut/cut-lut";

const VERTEX_SHADER = `#version 300 es
in vec2 aPosition;
out vec2 vTextureCoord;
void main() {
    vTextureCoord = aPosition * 0.5 + 0.5;
    gl_Position = vec4(aPosition, 0.0, 1.0);
}`;

const FRAGMENT_SHADER = `#version 300 es
precision highp float;
precision highp sampler3D;
in vec2 vTextureCoord;
out vec4 outColor;
uniform sampler2D uVideo;
uniform sampler3D uLut;
uniform float uSize;
uniform float uIntensity;
void main() {
    vec4 source = texture(uVideo, vTextureCoord);
    vec3 color = clamp(source.rgb, 0.0, 1.0);
    vec3 coordinate = (color * (uSize - 1.0) + 0.5) / uSize;
    vec3 mapped = texture(uLut, coordinate).rgb;
    outColor = vec4(mix(color, mapped, clamp(uIntensity, 0.0, 1.0)), source.a);
}`;

function compileShader(gl: WebGL2RenderingContext, type: number, source: string) {
    const shader = gl.createShader(type);
    if (!shader) return null;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
        gl.deleteShader(shader);
        return null;
    }
    return shader;
}

/**
 * 预览层：把当前主视频帧用 WebGL2 3D 纹理套 LUT 后覆盖在视频元素上。
 * 主视频自身在 LUT 激活时不加 CSS grade filter，由这一层统一承接 grade 的近似 CSS filter。
 */
export function CutLutVideo({ video, lut, intensity, width, height, style }: { video: RefObject<HTMLVideoElement | HTMLImageElement | null>; lut: CutLut; intensity: number; width: number; height: number; style?: CSSProperties }) {
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const drawRef = useRef<(() => void) | null>(null);
    const intensityRef = useRef(intensity);
    intensityRef.current = intensity;

    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        const gl = canvas.getContext("webgl2", { alpha: false, premultipliedAlpha: false });
        if (!gl) return;
        const vertex = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER);
        const fragment = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER);
        if (!vertex || !fragment) return;
        const program = gl.createProgram();
        if (!program) return;
        gl.attachShader(program, vertex);
        gl.attachShader(program, fragment);
        gl.linkProgram(program);
        if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return;
        gl.useProgram(program);

        const buffer = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
        const position = gl.getAttribLocation(program, "aPosition");
        gl.enableVertexAttribArray(position);
        gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);

        const videoTexture = gl.createTexture();
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, videoTexture);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));

        const lutTexture = gl.createTexture();
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_3D, lutTexture);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE);
        gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA, lut.size, lut.size, lut.size, 0, gl.RGBA, gl.UNSIGNED_BYTE, cutLutToRgba(lut));

        const videoLocation = gl.getUniformLocation(program, "uVideo");
        const lutLocation = gl.getUniformLocation(program, "uLut");
        const sizeLocation = gl.getUniformLocation(program, "uSize");
        const intensityLocation = gl.getUniformLocation(program, "uIntensity");

        drawRef.current = () => {
            const element = video.current;
            if (!element || (element instanceof HTMLVideoElement && element.readyState < 2)) return;
            const w = element instanceof HTMLImageElement ? element.naturalWidth : element.videoWidth;
            const h = element instanceof HTMLImageElement ? element.naturalHeight : element.videoHeight;
            if (!w || !h) return;
            if (gl.isContextLost()) return;
            gl.clearColor(0, 0, 0, 1);
            gl.clear(gl.COLOR_BUFFER_BIT);
            const scale = Math.min(canvas.width / w, canvas.height / h);
            const drawWidth = Math.max(1, Math.round(w * scale));
            const drawHeight = Math.max(1, Math.round(h * scale));
            gl.viewport(Math.floor((canvas.width - drawWidth) / 2), Math.floor((canvas.height - drawHeight) / 2), drawWidth, drawHeight);
            gl.activeTexture(gl.TEXTURE0);
            gl.bindTexture(gl.TEXTURE_2D, videoTexture);
            gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, element);
            gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
            gl.activeTexture(gl.TEXTURE1);
            gl.bindTexture(gl.TEXTURE_3D, lutTexture);
            gl.uniform1i(videoLocation, 0);
            gl.uniform1i(lutLocation, 1);
            gl.uniform1f(sizeLocation, lut.size);
            gl.uniform1f(intensityLocation, intensityRef.current);
            gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        };
        return () => {
            drawRef.current = null;
            gl.deleteTexture(videoTexture);
            gl.deleteTexture(lutTexture);
            gl.deleteBuffer(buffer);
            gl.deleteProgram(program);
            gl.deleteShader(vertex);
            gl.deleteShader(fragment);
        };
    }, [lut, video]);

    useEffect(() => {
        let frame = 0;
        let lastDrawAt = 0;
        let lastVideoTime = -1;
        let lastVideo: HTMLVideoElement | null = null;
        let dirty = true;
        const markDirty = () => {
            dirty = true;
        };
        markDirty();
        const element = video.current;
        if (element instanceof HTMLImageElement) {
            const draw = () => drawRef.current?.();
            element.addEventListener("load", draw);
            if (element.complete) draw();
            return () => element.removeEventListener("load", draw);
        }
        element?.addEventListener("seeked", markDirty);
        element?.addEventListener("loadeddata", markDirty);
        const tick = (now: number) => {
            const current = video.current;
            if (current instanceof HTMLVideoElement && current.readyState >= 2) {
                if (current !== lastVideo || current.currentTime !== lastVideoTime || dirty) {
                    if (now - lastDrawAt >= 30) {
                        drawRef.current?.();
                        lastVideo = current;
                        lastVideoTime = current.currentTime;
                        lastDrawAt = now;
                        dirty = false;
                    }
                }
            }
            frame = requestAnimationFrame(tick);
        };
        frame = requestAnimationFrame(tick);
        return () => {
            cancelAnimationFrame(frame);
            element?.removeEventListener("seeked", markDirty);
            element?.removeEventListener("loadeddata", markDirty);
        };
    }, [intensity, lut, video, width, height]);

    return <canvas ref={canvasRef} className="cut-lut-video" width={width} height={height} aria-hidden style={style} />;
}
