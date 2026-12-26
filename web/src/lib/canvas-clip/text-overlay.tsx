import { useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { Minus, PencilLine, Plus, Trash2 } from "lucide-react";
import { cutCaptionBox, cutCaptionFontScale, cutCaptionStyleWithScale, CUT_CAPTION_FONT_SCALE_MAX, CUT_CAPTION_FONT_SCALE_MIN, type CutCaptionBox, type CutCaptionStyle } from "@/lib/cut/cut-caption";
import type { CutTextLayer } from "@/lib/cut/cut-text";

export type CutTextOverlayPatch = Partial<Pick<CutTextLayer, "text" | "x" | "y" | "fontScale">>;

export type CutTextInteraction = {
    selectedId: string | null;
    disabled?: boolean;
    onSelect: (id: string | null) => void;
    onChange: (id: string, patch: CutTextOverlayPatch) => void;
    onDelete: (id: string) => void;
};

export type CutTextOverlayItem = {
    id: string;
    text: string;
    style: CutCaptionStyle;
    /** 双语字幕等画面文字与可编辑正文不同时，用于原地编辑的正文。 */
    editText?: string;
    x?: number;
    y?: number;
    fontScale?: number;
};

type TextEntry = { layer: CutTextOverlayItem; box: CutCaptionBox; style: CutCaptionStyle };

type Preview = { id: string; x: number; y: number; fontScale: number };

type Gesture =
    | {
          kind: "move";
          pointerId: number;
          id: string;
          startX: number;
          startY: number;
          originX: number;
          originY: number;
          fontScale: number;
          moved: boolean;
          x: number;
          y: number;
      }
    | {
          kind: "scale";
          pointerId: number;
          id: string;
          startDistance: number;
          startScale: number;
          centerX: number;
          centerY: number;
          moved: boolean;
          x: number;
          y: number;
          fontScale: number;
      };

function clamp(value: number) {
    return Math.max(0, Math.min(1, value));
}

function round(value: number) {
    return Math.round(value * 1000) / 1000;
}

export function CutTextOverlay({ items, width, height, interaction, noun = "文本" }: { items: CutTextOverlayItem[]; width: number; height: number; interaction: CutTextInteraction; noun?: string }) {
    const { selectedId, disabled, onSelect, onChange, onDelete } = interaction;
    const root = useRef<HTMLDivElement>(null);
    const measure = useMemo(() => document.createElement("canvas").getContext("2d"), []);
    const [preview, setPreview] = useState<Preview | null>(null);
    const [editing, setEditing] = useState<{ id: string; value: string } | null>(null);
    const editingRef = useRef(editing);
    editingRef.current = editing;
    const gesture = useRef<Gesture | null>(null);

    const effectiveTexts = items.map((layer) => (preview && preview.id === layer.id ? { ...layer, x: preview.x, y: preview.y, fontScale: preview.fontScale } : layer));
    const entries: TextEntry[] = [];
    if (measure) {
        for (const layer of effectiveTexts) {
            const style = cutCaptionStyleWithScale(layer.style, layer.fontScale);
            const box = cutCaptionBox(measure, layer.text, style, width, height, { x: layer.x, y: layer.y });
            if (box && box.width > 0 && box.height > 0) entries.push({ layer, box, style });
        }
    }
    const selected = entries.find((entry) => entry.layer.id === selectedId);

    function bounds() {
        return root.current?.getBoundingClientRect();
    }

    function startMove(event: ReactPointerEvent<HTMLDivElement>, entry: TextEntry) {
        if (disabled || event.button !== 0 || editing) return;
        event.stopPropagation();
        event.preventDefault();
        onSelect(entry.layer.id);
        const rect = bounds();
        if (!rect?.width || !rect?.height) return;
        const x = entry.box.centerX / width;
        const y = entry.box.centerY / height;
        const fontScale = cutCaptionFontScale(entry.layer.fontScale);
        gesture.current = {
            kind: "move",
            pointerId: event.pointerId,
            id: entry.layer.id,
            startX: event.clientX,
            startY: event.clientY,
            originX: x,
            originY: y,
            fontScale,
            moved: false,
            x,
            y,
        };
        event.currentTarget.setPointerCapture(event.pointerId);
        setPreview({ id: entry.layer.id, x, y, fontScale });
    }

    function startScale(event: ReactPointerEvent<HTMLSpanElement>, entry: TextEntry) {
        if (disabled || event.button !== 0 || editing) return;
        event.stopPropagation();
        event.preventDefault();
        onSelect(entry.layer.id);
        const rect = bounds();
        if (!rect?.width || !rect?.height) return;
        const centerX = entry.box.centerX / width;
        const centerY = entry.box.centerY / height;
        const pointerX = rect.left + centerX * rect.width;
        const pointerY = rect.top + centerY * rect.height;
        const startDistance = Math.max(1, Math.hypot(event.clientX - pointerX, event.clientY - pointerY));
        const fontScale = cutCaptionFontScale(entry.layer.fontScale);
        gesture.current = {
            kind: "scale",
            pointerId: event.pointerId,
            id: entry.layer.id,
            startDistance,
            startScale: fontScale,
            centerX,
            centerY,
            moved: false,
            x: centerX,
            y: centerY,
            fontScale,
        };
        event.currentTarget.setPointerCapture(event.pointerId);
        setPreview({ id: entry.layer.id, x: centerX, y: centerY, fontScale });
    }

    function moveGesture(event: ReactPointerEvent<HTMLElement>) {
        const current = gesture.current;
        if (!current || current.pointerId !== event.pointerId) return;
        const rect = bounds();
        if (!rect?.width || !rect?.height) return;
        if (current.kind === "move") {
            const dx = event.clientX - current.startX;
            const dy = event.clientY - current.startY;
            if (!current.moved && Math.hypot(dx, dy) < 2) return;
            current.moved = true;
            current.x = clamp(current.originX + dx / rect.width);
            current.y = clamp(current.originY + dy / rect.height);
            setPreview({ id: current.id, x: current.x, y: current.y, fontScale: current.fontScale });
            return;
        }
        const centerX = rect.left + current.centerX * rect.width;
        const centerY = rect.top + current.centerY * rect.height;
        const distance = Math.hypot(event.clientX - centerX, event.clientY - centerY);
        if (!current.moved && Math.abs(distance - current.startDistance) < 1) return;
        current.moved = true;
        current.fontScale = cutCaptionFontScale(current.startScale * (distance / current.startDistance));
        setPreview({ id: current.id, x: current.x, y: current.y, fontScale: current.fontScale });
    }

    function endGesture(event: ReactPointerEvent<HTMLElement>) {
        const current = gesture.current;
        if (!current || current.pointerId !== event.pointerId) return;
        gesture.current = null;
        setPreview(null);
        if (!current.moved) return;
        if (current.kind === "move") {
            onChange(current.id, { x: round(current.x), y: round(current.y) });
            return;
        }
        onChange(current.id, { fontScale: round(current.fontScale), x: round(current.x), y: round(current.y) });
    }

    function startEditing(id: string, text: string) {
        if (disabled) return;
        onSelect(id);
        setEditing({ id, value: text });
    }

    function finishEditing(save: boolean) {
        const current = editingRef.current;
        if (!current) return;
        editingRef.current = null;
        setEditing(null);
        if (!save) return;
        const value = current.value.trim();
        const originalEntry = items.find((layer) => layer.id === current.id);
        const original = originalEntry?.editText ?? originalEntry?.text ?? "";
        if (value && value !== original) onChange(current.id, { text: value });
    }

    function handleKeyDown(event: ReactKeyboardEvent<HTMLDivElement>, entry: TextEntry) {
        if (disabled) return;
        if (event.key === "Enter") {
            event.preventDefault();
            event.stopPropagation();
            startEditing(entry.layer.id, entry.layer.editText ?? entry.layer.text);
            return;
        }
        if (event.key === "Escape") {
            onSelect(null);
            return;
        }
        if (event.key === "Delete" || event.key === "Backspace") {
            event.preventDefault();
            event.stopPropagation();
            onDelete(entry.layer.id);
            return;
        }
        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight" && event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
        event.preventDefault();
        event.stopPropagation();
        const step = event.shiftKey ? 0.02 : 0.005;
        const x = (entry.layer.x ?? entry.box.centerX / width) + (event.key === "ArrowLeft" ? -step : event.key === "ArrowRight" ? step : 0);
        const y = (entry.layer.y ?? entry.box.centerY / height) + (event.key === "ArrowUp" ? -step : event.key === "ArrowDown" ? step : 0);
        onChange(entry.layer.id, { x: round(clamp(x)), y: round(clamp(y)) });
    }

    function adjustFontScale(entry: TextEntry, direction: number) {
        const current = cutCaptionFontScale(entry.layer.fontScale);
        const next = cutCaptionFontScale(direction > 0 ? current * 1.1 : current / 1.1);
        if (next === current) return;
        onChange(entry.layer.id, {
            fontScale: Math.round(next * 100) / 100,
            x: round(entry.box.centerX / width),
            y: round(entry.box.centerY / height),
        });
    }

    function boxStyle(box: CutCaptionBox): CSSProperties {
        return {
            left: `${(box.left / width) * 100}%`,
            top: `${(box.top / height) * 100}%`,
            width: `${(box.width / width) * 100}%`,
            height: `${(box.height / height) * 100}%`,
        };
    }

    return (
        <div className="cut-text-edit-layer" ref={root} aria-label="画面文字交互层" style={{ zIndex: interaction.selectedId ? 4 : 3 }}>
            {entries.map((entry) => {
                const isSelected = entry.layer.id === selectedId;
                return (
                    <div
                        key={entry.layer.id}
                        className={`cut-text-hit${isSelected ? " is-selected" : ""}`}
                        style={boxStyle(entry.box)}
                        role="button"
                        tabIndex={disabled ? -1 : 0}
                        aria-label={`编辑${noun} ${entry.layer.text}`}
                        aria-pressed={isSelected}
                        onPointerDown={(event) => startMove(event, entry)}
                        onPointerMove={moveGesture}
                        onPointerUp={endGesture}
                        onPointerCancel={endGesture}
                        onDoubleClick={(event) => {
                            event.stopPropagation();
                            startEditing(entry.layer.id, entry.layer.editText ?? entry.layer.text);
                        }}
                        onKeyDown={(event) => handleKeyDown(event, entry)}
                        onFocus={() => {
                            if (!isSelected) onSelect(entry.layer.id);
                        }}
                    >
                        {isSelected && (
                            <>
                                {(["nw", "ne", "sw", "se"] as const).map((corner) => (
                                    <span key={corner} className={`cut-text-handle is-${corner}`} aria-hidden="true" onPointerDown={(event) => startScale(event, entry)} onPointerMove={moveGesture} onPointerUp={endGesture} onPointerCancel={endGesture} />
                                ))}
                            </>
                        )}
                    </div>
                );
            })}
            {selected && !editing && !disabled && (
                <div
                    className="cut-text-toolbar"
                    style={{
                        left: `${Math.max(15, Math.min(85, (selected.box.centerX / width) * 100))}%`,
                        top: selected.box.top > height * 0.12 ? `${(selected.box.top / height) * 100}%` : `${((selected.box.top + selected.box.height) / height) * 100}%`,
                        transform: selected.box.top > height * 0.12 ? "translate(-50%, calc(-100% - 8px))" : "translate(-50%, 8px)",
                    }}
                    onPointerDown={(event) => event.stopPropagation()}
                >
                    <button type="button" aria-label="编辑文字" title="编辑文字" onClick={() => startEditing(selected.layer.id, selected.layer.editText ?? selected.layer.text)}>
                        <PencilLine aria-hidden />
                    </button>
                    <button type="button" aria-label="减小字号" title="减小字号" disabled={cutCaptionFontScale(selected.layer.fontScale) <= CUT_CAPTION_FONT_SCALE_MIN} onClick={() => adjustFontScale(selected, -1)}>
                        <Minus aria-hidden />
                    </button>
                    <output aria-label="当前字号">{selected.box.fontSize}</output>
                    <button type="button" aria-label="增大字号" title="增大字号" disabled={cutCaptionFontScale(selected.layer.fontScale) >= CUT_CAPTION_FONT_SCALE_MAX} onClick={() => adjustFontScale(selected, 1)}>
                        <Plus aria-hidden />
                    </button>
                    <button type="button" aria-label={`删除${noun}`} title={`删除${noun}`} onClick={() => onDelete(selected.layer.id)}>
                        <Trash2 aria-hidden />
                    </button>
                </div>
            )}
            {editing &&
                (() => {
                    const entry = entries.find((item) => item.layer.id === editing.id);
                    if (!entry) return null;
                    const fontSize = entry.box.fontSize;
                    return (
                        <textarea
                            className="cut-text-editor"
                            aria-label="编辑画面文字"
                            value={editing.value}
                            autoFocus
                            rows={1}
                            onFocus={(event) => event.currentTarget.select()}
                            onChange={(event) => {
                                const element = event.currentTarget;
                                element.style.height = "auto";
                                element.style.height = `${element.scrollHeight}px`;
                                setEditing({ id: editing.id, value: element.value });
                            }}
                            onBlur={() => finishEditing(true)}
                            onKeyDown={(event) => {
                                event.stopPropagation();
                                if (event.key === "Escape") {
                                    event.preventDefault();
                                    finishEditing(false);
                                } else if (event.key === "Enter" && !event.shiftKey) {
                                    event.preventDefault();
                                    finishEditing(true);
                                }
                            }}
                            style={{
                                left: `${(entry.box.left / width) * 100}%`,
                                top: `${(entry.box.top / height) * 100}%`,
                                width: `${(Math.max(entry.box.width, fontSize * 3) / width) * 100}%`,
                                minHeight: `${(entry.box.height / height) * 100}%`,
                                fontSize: `calc(min(100cqw, ${(width / height) * 100}cqh) * ${fontSize / width})`,
                                fontWeight: entry.style.fontWeight,
                                color: entry.style.color,
                            }}
                        />
                    );
                })()}
        </div>
    );
}
