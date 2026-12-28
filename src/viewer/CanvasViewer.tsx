import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { SCANS, SCAN_KINDS, distanceMm, formatMm, type NormPoint, type ScanKind } from "./scanModel.ts";
import { IMAGE_SIZE, renderSlice } from "./scanRenderer.ts";
import type { CanvasViewerAdapter, ViewerAnnotation } from "./mockViewerAdapter.ts";

export type ViewerTool = "caliper" | "pin";

export interface CanvasViewerProps {
  readonly adapter: CanvasViewerAdapter;
  /** Hide the scan switcher when the host controls the study. */
  readonly showScanPicker?: boolean;
  readonly compact?: boolean;
}

interface DragState {
  readonly start: NormPoint;
  current: NormPoint;
}

export function CanvasViewer({ adapter, showScanPicker = true }: CanvasViewerProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [, force] = useState(0);
  const rerender = useCallback(() => force((n) => n + 1), []);
  const [tool, setTool] = useState<ViewerTool>("caliper");
  const [wl, setWl] = useState(() => ({
    window: SCANS[adapter.currentScan].defaultWindow,
    level: SCANS[adapter.currentScan].defaultLevel,
  }));
  const dragRef = useRef<DragState | null>(null);
  const pulseRef = useRef<{ id: string; start: number } | null>(null);
  const imageCache = useRef<{ key: string; canvas: HTMLCanvasElement } | null>(null);

  const scan = adapter.currentScan;
  const info = SCANS[scan];

  useEffect(() => {
    const off = adapter.subscribeDemo((e) => {
      if (e.type === "studyChanged") {
        setWl({ window: SCANS[e.scan].defaultWindow, level: SCANS[e.scan].defaultLevel });
      }
      if (e.type === "highlight" && e.id) {
        pulseRef.current = { id: e.id, start: performance.now() };
      }
      rerender();
    });
    return off;
  }, [adapter, rerender]);

  const getImage = useCallback(() => {
    const key = [scan, adapter.currentSlice, wl.window, wl.level].join("|");
    if (imageCache.current?.key === key) return imageCache.current.canvas;
    const off = document.createElement("canvas");
    off.width = IMAGE_SIZE;
    off.height = IMAGE_SIZE;
    const ctx = off.getContext("2d");
    if (ctx) {
      const pixels = renderSlice(scan, adapter.currentSlice, wl);
      ctx.putImageData(new ImageData(new Uint8ClampedArray(pixels), IMAGE_SIZE, IMAGE_SIZE), 0, 0);
    }
    imageCache.current = { key, canvas: off };
    return off;
  }, [scan, adapter, wl]);

  // Draw loop (also animates highlight pulses).
  useEffect(() => {
    let raf = 0;
    const draw = () => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      const size = Math.max(1, Math.round(rect.width * dpr));
      if (canvas.width !== size || canvas.height !== size) {
        canvas.width = size;
        canvas.height = size;
      }
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.setTransform(size / IMAGE_SIZE, 0, 0, size / IMAGE_SIZE, 0, 0);
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(getImage(), 0, 0);

      const now = performance.now();
      const pulse = pulseRef.current;
      const pulseActive = pulse && now - pulse.start < 2400;
      if (pulse && !pulseActive) pulseRef.current = null;

      for (const a of adapter.listAnnotations()) {
        if (a.slice !== adapter.currentSlice) continue;
        const highlighted = adapter.highlightedId === a.id;
        const phase = highlighted && pulseActive ? (now - pulse!.start) / 2400 : 0;
        drawAnnotation(ctx, a, highlighted, phase);
      }

      const drag = dragRef.current;
      if (drag) {
        drawCaliper(ctx, drag.start, drag.current, "#67e8f9", false, 0);
        const mm = distanceMm(scan, drag.start, drag.current);
        drawLabel(ctx, formatMm(mm), drag.current.x * IMAGE_SIZE + 12, drag.current.y * IMAGE_SIZE - 12, "#67e8f9");
      }

      drawOverlayText(ctx, adapter, wl.window, wl.level);
      if (pulseActive) raf = requestAnimationFrame(draw);
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  });

  const toNorm = (ev: React.PointerEvent<HTMLCanvasElement>): NormPoint => {
    const rect = ev.currentTarget.getBoundingClientRect();
    return { x: (ev.clientX - rect.left) / rect.width, y: (ev.clientY - rect.top) / rect.height };
  };

  const onPointerDown = (ev: React.PointerEvent<HTMLCanvasElement>) => {
    if (ev.button !== 0) return;
    const p = toNorm(ev);
    if (tool === "pin") {
      adapter.addPin(p);
      return;
    }
    ev.currentTarget.setPointerCapture(ev.pointerId);
    dragRef.current = { start: p, current: p };
    rerender();
  };

  const onPointerMove = (ev: React.PointerEvent<HTMLCanvasElement>) => {
    if (!dragRef.current) return;
    dragRef.current.current = toNorm(ev);
    rerender();
  };

  const onPointerUp = (ev: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    dragRef.current = null;
    adapter.addCaliper(drag.start, toNorm(ev));
    rerender();
  };

  const onWheel = (ev: React.WheelEvent<HTMLCanvasElement>) => {
    if (info.slices <= 1) return;
    adapter.setSlice(adapter.currentSlice + (ev.deltaY > 0 ? 1 : -1));
  };

  const annotations = adapter.listAnnotations();
  const otherSliceCount = annotations.filter((a) => a.slice !== adapter.currentSlice).length;

  const scanButtons = useMemo(
    () =>
      SCAN_KINDS.map((k) => (
        <button
          key={k}
          type="button"
          className={"chip" + (k === scan ? " active" : "")}
          onClick={() => adapter.setScan(k)}
          data-testid={"scan-" + k}
        >
          {SCANS[k].title}
        </button>
      )),
    [scan, adapter]
  );

  return (
    <div className="viewer" data-testid="canvas-viewer">
      <div className="viewer-toolbar">
        {showScanPicker && <div className="chips">{scanButtons}</div>}
        <div className="tool-group" role="group" aria-label="Viewer tools">
          <button
            type="button"
            className={"tool" + (tool === "caliper" ? " active" : "")}
            onClick={() => setTool("caliper")}
            title="Click and drag to measure"
            data-testid="tool-caliper"
          >
            ⟷ Caliper
          </button>
          <button
            type="button"
            className={"tool" + (tool === "pin" ? " active" : "")}
            onClick={() => setTool("pin")}
            title="Click to drop a finding pin"
            data-testid="tool-pin"
          >
            📍 Pin
          </button>
          <button type="button" className="tool" onClick={() => adapter.measureLesion()} data-testid="auto-measure">
            ✨ Measure lesion
          </button>
          <button
            type="button"
            className="tool"
            onClick={() => adapter.clearAnnotations()}
            disabled={annotations.length === 0}
          >
            Clear
          </button>
        </div>
      </div>

      <div className="viewer-stage">
        <canvas
          ref={canvasRef}
          className={"viewer-canvas tool-" + tool}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onWheel={onWheel}
          data-testid="viewer-canvas"
        />
      </div>

      <div className="viewer-controls">
        {info.slices > 1 ? (
          <label className="slider">
            <span>
              Slice <b>{adapter.currentSlice}</b>/{info.slices}
            </span>
            <input
              type="range"
              min={1}
              max={info.slices}
              value={adapter.currentSlice}
              onChange={(e) => adapter.setSlice(Number(e.target.value))}
              data-testid="slice-slider"
            />
          </label>
        ) : (
          <span className="muted">Single PA view</span>
        )}
        <label className="slider">
          <span>
            Window <b>{wl.window}</b>
          </span>
          <input
            type="range"
            min={50}
            max={2500}
            value={wl.window}
            onChange={(e) => setWl((s) => ({ ...s, window: Number(e.target.value) }))}
          />
        </label>
        <label className="slider">
          <span>
            Level <b>{wl.level}</b>
          </span>
          <input
            type="range"
            min={-1000}
            max={1200}
            value={wl.level}
            onChange={(e) => setWl((s) => ({ ...s, level: Number(e.target.value) }))}
          />
        </label>
        <button
          type="button"
          className="link"
          onClick={() => setWl({ window: info.defaultWindow, level: info.defaultLevel })}
        >
          Reset W/L
        </button>
      </div>
      <div className="viewer-hint muted">
        {tool === "caliper"
          ? "Caliper: click and drag across the image to measure in mm."
          : "Pin: click on the image to drop a numbered finding pin."}
        {otherSliceCount > 0 && " · " + otherSliceCount + " annotation(s) on other slices."}
      </div>
    </div>
  );
}

function drawAnnotation(ctx: CanvasRenderingContext2D, a: ViewerAnnotation, highlighted: boolean, phase: number) {
  if (a.kind === "caliper") {
    drawCaliper(ctx, a.a, a.b, highlighted ? "#fef08a" : "#facc15", highlighted, phase);
    const lx = Math.max(a.a.x, a.b.x) * IMAGE_SIZE + 10;
    const ly = Math.min(a.a.y, a.b.y) * IMAGE_SIZE - 10;
    drawLabel(ctx, a.label ?? a.id, lx, ly, highlighted ? "#fef08a" : "#facc15");
  } else {
    const x = a.a.x * IMAGE_SIZE;
    const y = a.a.y * IMAGE_SIZE;
    if (highlighted) {
      ctx.beginPath();
      ctx.arc(x, y, 16 + phase * 30, 0, Math.PI * 2);
      ctx.strokeStyle = "rgba(251, 146, 60, " + (1 - phase) + ")";
      ctx.lineWidth = 3;
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.arc(x, y, highlighted ? 13 : 10, 0, Math.PI * 2);
    ctx.fillStyle = highlighted ? "#fb923c" : "#f97316";
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = "#fff7ed";
    ctx.stroke();
    ctx.fillStyle = "#1c1917";
    ctx.font = "bold 12px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(String(a.index), x, y + 0.5);
    drawLabel(ctx, "F" + a.index + " " + a.region, x + 16, y - 14, "#fdba74");
  }
}

function drawCaliper(
  ctx: CanvasRenderingContext2D,
  a: NormPoint,
  b: NormPoint,
  color: string,
  highlighted: boolean,
  phase: number
) {
  const x1 = a.x * IMAGE_SIZE;
  const y1 = a.y * IMAGE_SIZE;
  const x2 = b.x * IMAGE_SIZE;
  const y2 = b.y * IMAGE_SIZE;
  const ang = Math.atan2(y2 - y1, x2 - x1) + Math.PI / 2;
  const tick = highlighted ? 11 : 8;
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = highlighted ? 3 : 2;
  ctx.shadowColor = "rgba(0,0,0,0.8)";
  ctx.shadowBlur = 3;
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  for (const [x, y] of [
    [x1, y1],
    [x2, y2],
  ]) {
    ctx.moveTo(x - Math.cos(ang) * tick, y - Math.sin(ang) * tick);
    ctx.lineTo(x + Math.cos(ang) * tick, y + Math.sin(ang) * tick);
  }
  ctx.stroke();
  if (highlighted) {
    ctx.shadowBlur = 0;
    ctx.beginPath();
    ctx.arc((x1 + x2) / 2, (y1 + y2) / 2, 14 + phase * 36, 0, Math.PI * 2);
    ctx.strokeStyle = "rgba(254, 240, 138, " + (1 - phase) + ")";
    ctx.lineWidth = 3;
    ctx.stroke();
  }
  ctx.restore();
}

function drawLabel(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, color: string) {
  ctx.save();
  ctx.font = "600 14px system-ui, sans-serif";
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  const w = ctx.measureText(text).width;
  const px = Math.min(x, IMAGE_SIZE - w - 10);
  ctx.fillStyle = "rgba(0,0,0,0.55)";
  ctx.fillRect(px - 4, y - 10, w + 8, 20);
  ctx.fillStyle = color;
  ctx.fillText(text ?? "", px, y);
  ctx.restore();
}

function drawOverlayText(
  ctx: CanvasRenderingContext2D,
  adapter: CanvasViewerAdapter,
  windowWidth: number,
  level: number
) {
  const info = SCANS[adapter.currentScan];
  ctx.save();
  ctx.font = "13px ui-monospace, SFMono-Regular, Menlo, monospace";
  ctx.fillStyle = "rgba(226, 232, 240, 0.85)";
  ctx.strokeStyle = "rgba(0, 0, 0, 0.85)";
  ctx.lineWidth = 3;
  ctx.lineJoin = "round";
  ctx.textBaseline = "top";
  ctx.textAlign = "left";
  ctx.strokeText("SYNTHETIC DEMO · NO PHI", 10, 10); ctx.fillText("SYNTHETIC DEMO · NO PHI", 10, 10);
  ctx.strokeText(info.description, 10, 28); ctx.fillText(info.description, 10, 28);
  ctx.strokeText(info.modality, 10, 46); ctx.fillText(info.modality, 10, 46);
  ctx.textAlign = "right";
  if (info.slices > 1) ctx.strokeText("Im: " + adapter.currentSlice + "/" + info.slices, IMAGE_SIZE - 10, 10); ctx.fillText("Im: " + adapter.currentSlice + "/" + info.slices, IMAGE_SIZE - 10, 10);
  ctx.textBaseline = "bottom";
  ctx.textAlign = "left";
  ctx.strokeText("W: " + windowWidth + "  L: " + level + (info.windowLabel ? " " + info.windowLabel : ""), 10, IMAGE_SIZE - 10); ctx.fillText("W: " + windowWidth + "  L: " + level + (info.windowLabel ? " " + info.windowLabel : ""), 10, IMAGE_SIZE - 10);
  ctx.textAlign = "right";
  ctx.strokeText("FOV " + info.fovMm + " mm", IMAGE_SIZE - 10, IMAGE_SIZE - 10); ctx.fillText("FOV " + info.fovMm + " mm", IMAGE_SIZE - 10, IMAGE_SIZE - 10);
  // Orientation markers (radiology convention: patient's right on image left).
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.strokeText("R", 8, IMAGE_SIZE / 2); ctx.fillText("R", 8, IMAGE_SIZE / 2);
  ctx.textAlign = "right";
  ctx.strokeText("L", IMAGE_SIZE - 8, IMAGE_SIZE / 2); ctx.fillText("L", IMAGE_SIZE - 8, IMAGE_SIZE / 2);
  ctx.restore();
}
