import {
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import * as pdfjs from "pdfjs-dist";
import type { Geometry } from "../../../packages/shared/src/model";
import "./preview.css";
pdfjs.GlobalWorkerOptions.workerSrc = new URL(
  "pdf.worker.min.mjs",
  window.location.href,
).href;
export interface Point {
  x: number;
  y: number;
}
type Target = "page" | "dates" | "grid";
interface Props {
  bytes: Uint8Array | null;
  page?: number;
  geometry?: Geometry | null;
  margin?: number;
  calibrating?: boolean;
  points?: Point[];
  onPoint?: (p: Point) => void;
  onError?: (s: string) => void;
  usedColumns?: number;
  usedRows?: number[];
  updating?: boolean;
  onRendered?: (bytes: Uint8Array) => void;
}
const MIN_SCALE = 0.2,
  MAX_SCALE = 8;
export function PdfPreview({
  bytes,
  page = 1,
  geometry,
  margin = 5,
  calibrating = false,
  points = [],
  onPoint,
  onError,
  usedColumns,
  usedRows,
  updating = false,
  onRendered,
}: Props) {
  const [paint, setPaint] = useState<{
    bytes: Uint8Array | null;
    scale: number;
    x: number;
    y: number;
    width: number;
    height: number;
  } | null>(null);
  const viewportRef = useRef<HTMLDivElement>(null),
    canvas = useRef<HTMLCanvasElement>(null),
    mini = useRef<HTMLCanvasElement>(null);
  const [pdfPage, setPdfPage] = useState<pdfjs.PDFPageProxy | null>(null),
    [size, setSize] = useState({ width: 595, height: 842 }),
    [box, setBox] = useState({ width: 480, height: 550 });
  const [scale, setScale] = useState(0.6),
    [center, setCenter] = useState<Point>({ x: 297.5, y: 421 }),
    [target, setTarget] = useState<Target | null>("page");
  const [expanded, setExpanded] = useState(false),
    [loading, setLoading] = useState(false),
    [dragging, setDragging] = useState(false);
  const drag = useRef<{
      x: number;
      y: number;
      center: Point;
      moved: boolean;
    } | null>(null),
    ignoreClick = useRef(false),
    activeRender = useRef<pdfjs.RenderTask | null>(null);
  const stateRef = useRef({ scale, center, box });
  stateRef.current = { scale, center, box };
  const renderedRef = useRef(onRendered);
  renderedRef.current = onRendered;
  const errorRef = useRef(onError);
  errorRef.current = onError;
  useEffect(() => {
    const node = viewportRef.current;
    if (!node) return;
    const observer = new ResizeObserver(([entry]) =>
      setBox({
        width: entry.contentRect.width,
        height: entry.contentRect.height,
      }),
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [!!bytes]);
  useEffect(() => {
    if (!bytes) {
      setPdfPage(null);
      return;
    }
    let cancelled = false;
    activeRender.current?.cancel();
    setPdfPage(null);
    setLoading(true);
    const load = pdfjs.getDocument({
      data: bytes.slice(),
      useSystemFonts: true,
    });
    void (async () => {
      try {
        const doc = await load.promise;
        if (cancelled) return;
        const p = await doc.getPage(page);
        if (cancelled) return;
        const v = p.getViewport({ scale: 1 });
        setSize({ width: v.width, height: v.height });
        setPdfPage(p);
      } catch (e) {
        if (!cancelled)
          errorRef.current?.(
            "Не удалось показать PDF. " + (e as Error).message,
          );
      }
    })();
    return () => {
      cancelled = true;
      activeRender.current?.cancel();
      void load.destroy();
    };
  }, [bytes, page]);
  function region(which: Target) {
    if (which === "page" || !geometry)
      return { left: 0, top: 0, right: size.width, bottom: size.height };
    const columns = geometry.columns;
    const end = Math.min(columns.length - 1, usedColumns || columns.length - 1);
    const rows = usedRows?.length
      ? geometry.rows.filter((r) => usedRows.includes(r.id))
      : geometry.rows;
    return {
      left: Math.max(0, columns[0] - 5),
      right: Math.min(size.width, columns[end] + 5),
      top: Math.max(0, geometry.headerTop - 4),
      bottom:
        which === "dates"
          ? geometry.headerBottom + 4
          : Math.min(
              size.height,
              (rows.at(-1)?.bottom ?? geometry.headerBottom) + 5,
            ),
    };
  }
  function frame(which: Target) {
    const r = region(which),
      padding = 24;
    setScale(
      Math.max(
        MIN_SCALE,
        Math.min(
          MAX_SCALE,
          (box.width - padding) / Math.max(1, r.right - r.left),
          (box.height - padding) / Math.max(1, r.bottom - r.top),
        ),
      ),
    );
    setCenter({ x: (r.left + r.right) / 2, y: (r.top + r.bottom) / 2 });
    setTarget(which);
  }
  useEffect(() => {
    if (target) frame(target);
  }, [
    box.width,
    box.height,
    size.width,
    size.height,
    geometry,
    usedColumns,
    target,
  ]);
  function zoomTo(next: number, anchor?: Point) {
    const current = stateRef.current;
    const value = Math.max(MIN_SCALE, Math.min(MAX_SCALE, next));
    setTarget(null);
    if (anchor) {
      const dx = anchor.x - current.box.width / 2,
        dy = anchor.y - current.box.height / 2;
      setCenter({
        x: current.center.x + dx / current.scale - dx / value,
        y: current.center.y + dy / current.scale - dy / value,
      });
    }
    setScale(value);
  }
  function constrain(point: Point) {
    return {
      x: Math.max(0, Math.min(size.width, point.x)),
      y: Math.max(0, Math.min(size.height, point.y)),
    };
  }
  useEffect(() => {
    const node = viewportRef.current;
    if (!node) return;
    function wheel(event: WheelEvent) {
      event.preventDefault();
      const current = stateRef.current;
      if (event.ctrlKey || event.metaKey) {
        const r = node!.getBoundingClientRect();
        zoomTo(current.scale * Math.exp(-event.deltaY * 0.008), {
          x: event.clientX - r.left,
          y: event.clientY - r.top,
        });
      } else {
        setTarget(null);
        setCenter(
          constrain({
            x:
              current.center.x +
              (event.shiftKey ? event.deltaY : event.deltaX) / current.scale,
            y:
              current.center.y +
              (event.shiftKey ? event.deltaX : event.deltaY) / current.scale,
          }),
        );
      }
    }
    node.addEventListener("wheel", wheel, { passive: false });
    return () => node.removeEventListener("wheel", wheel);
  }, [!!bytes, size.width, size.height]);
  useEffect(() => {
    if (!pdfPage || !canvas.current) return;
    let cancelled = false;
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    const off = document.createElement("canvas");
    off.width = Math.max(1, Math.round(box.width * ratio));
    off.height = Math.max(1, Math.round(box.height * ratio));
    const x = box.width / 2 - center.x * scale,
      y = box.height / 2 - center.y * scale;
    const task = pdfPage.render({
      canvas: off,
      canvasContext: off.getContext("2d")!,
      viewport: pdfPage.getViewport({ scale: scale * ratio }),
      transform: [1, 0, 0, 1, x * ratio, y * ratio],
      background: "rgba(0,0,0,0)",
    });
    activeRender.current = task;
    setLoading(true);
    void task.promise
      .then(() => {
        if (cancelled || !canvas.current) return;
        const c = canvas.current;
        c.width = off.width;
        c.height = off.height;
        const ctx = c.getContext("2d")!;
        ctx.fillStyle = "#e9ede4";
        ctx.fillRect(0, 0, c.width, c.height);
        ctx.fillStyle = "#fff";
        ctx.fillRect(
          x * ratio,
          y * ratio,
          size.width * scale * ratio,
          size.height * scale * ratio,
        );
        ctx.drawImage(off, 0, 0);
        if (bytes) renderedRef.current?.(bytes);
        setPaint({
          bytes,
          scale,
          x: center.x,
          y: center.y,
          width: box.width,
          height: box.height,
        });
        setLoading(false);
      })
      .catch((e) => {
        if (!cancelled && e.name !== "RenderingCancelledException") {
          setLoading(false);
          errorRef.current?.("Не удалось показать PDF. " + e.message);
        }
      });
    return () => {
      cancelled = true;
      task.cancel();
    };
  }, [pdfPage, scale, center, box, size]);
  useEffect(() => {
    if (!pdfPage || !mini.current) return;
    const c = mini.current;
    const s = 100 / size.width;
    c.width = 200;
    c.height = Math.round(size.height * s * 2);
    const task = pdfPage.render({
      canvas: c,
      canvasContext: c.getContext("2d")!,
      viewport: pdfPage.getViewport({ scale: s * 2 }),
    });
    void task.promise.catch(() => {});
    return () => task.cancel();
  }, [pdfPage, size]);
  useEffect(() => {
    if (!expanded) return;
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") setExpanded(false);
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [expanded]);
  function pointerDown(e: ReactPointerEvent) {
    if (e.button !== 0 || calibrating) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = {
      x: e.clientX,
      y: e.clientY,
      center: { ...center },
      moved: false,
    };
    setDragging(true);
  }
  function pointerMove(e: ReactPointerEvent) {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.x,
      dy = e.clientY - d.y;
    if (Math.abs(dx) + Math.abs(dy) > 3) d.moved = true;
    if (d.moved) {
      setTarget(null);
      setCenter(
        constrain({ x: d.center.x - dx / scale, y: d.center.y - dy / scale }),
      );
    }
  }
  function pointerUp() {
    ignoreClick.current = !!drag.current?.moved;
    drag.current = null;
    setDragging(false);
  }
  const offset = {
    x: box.width / 2 - center.x * scale,
    y: box.height / 2 - center.y * scale,
  };
  const inset = (margin * 72) / 25.4;
  const renderPending =
    !paint ||
    paint.bytes !== bytes ||
    paint.scale !== scale ||
    paint.x !== center.x ||
    paint.y !== center.y ||
    paint.width !== box.width ||
    paint.height !== box.height;
  const percent = Math.round((scale / (96 / 72)) * 100);
  if (!bytes)
    return (
      <div className="preview-empty">
        <h3>PDF не загружен</h3>
        <p>Добавьте журнал для предпросмотра.</p>
      </div>
    );
  return (
    <div
      className={"pdf-viewer " + (expanded ? "pdf-expanded" : "")}
      data-zoom={percent}
      data-target={target || "custom"}
      data-updating={loading || updating || renderPending ? "true" : "false"}
    >
      <div className="pdf-tools">
        <div className="pdf-targets">
          <button
            type="button"
            className={target === "page" ? "active" : ""}
            onClick={() => frame("page")}
          >
            Весь лист
          </button>
          <button
            type="button"
            disabled={!geometry}
            className={target === "dates" ? "active" : ""}
            onClick={() => frame("dates")}
          >
            Даты
          </button>
          <button
            type="button"
            disabled={!geometry}
            className={target === "grid" ? "active" : ""}
            onClick={() => frame("grid")}
          >
            Сетка
          </button>
        </div>
        <div className="pdf-zoom">
          <button
            type="button"
            aria-label="Уменьшить"
            disabled={scale <= MIN_SCALE}
            onClick={() => zoomTo(scale / 1.35)}
          >
            −
          </button>
          <output aria-label="Масштаб предпросмотра">{percent}%</output>
          <button
            type="button"
            aria-label="Увеличить"
            disabled={scale >= MAX_SCALE}
            onClick={() => zoomTo(scale * 1.35)}
          >
            +
          </button>
        </div>
        <button
          type="button"
          className="pdf-expand"
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? "Свернуть" : "Развернуть"}
        </button>
      </div>
      <div
        ref={viewportRef}
        className={
          "pdf-viewport " +
          (calibrating ? "calibrating" : "") +
          (dragging ? " dragging" : "")
        }
        tabIndex={0}
        role="region"
        aria-label="Область просмотра PDF"
        onPointerDown={pointerDown}
        onPointerMove={pointerMove}
        onPointerUp={pointerUp}
        onPointerCancel={pointerUp}
        onDoubleClick={(e) => {
          if (calibrating) return;
          const r = e.currentTarget.getBoundingClientRect();
          zoomTo(scale * 1.6, { x: e.clientX - r.left, y: e.clientY - r.top });
        }}
        onClick={(e) => {
          if (ignoreClick.current) {
            ignoreClick.current = false;
            return;
          }
          if (!calibrating) return;
          const r = e.currentTarget.getBoundingClientRect();
          onPoint?.({
            x: (e.clientX - r.left - offset.x) / scale,
            y: (e.clientY - r.top - offset.y) / scale,
          });
        }}
        onKeyDown={(e) => {
          if (e.key === "+" || e.key === "=") {
            e.preventDefault();
            zoomTo(scale * 1.35);
          }
          if (e.key === "-") {
            e.preventDefault();
            zoomTo(scale / 1.35);
          }
          if (e.key === "0") {
            e.preventDefault();
            frame("page");
          }
          if (
            ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)
          ) {
            e.preventDefault();
            setTarget(null);
            setCenter(
              constrain({
                x:
                  center.x +
                  (e.key === "ArrowRight"
                    ? 35
                    : e.key === "ArrowLeft"
                      ? -35
                      : 0) /
                    scale,
                y:
                  center.y +
                  (e.key === "ArrowDown" ? 35 : e.key === "ArrowUp" ? -35 : 0) /
                    scale,
              }),
            );
          }
        }}
      >
        <canvas ref={canvas} aria-label="Предпросмотр страницы PDF" />
        <svg
          className="paper-overlay"
          viewBox={`0 0 ${size.width} ${size.height}`}
          style={{
            left: offset.x,
            top: offset.y,
            width: size.width * scale,
            height: size.height * scale,
          }}
        >
          <rect
            x={inset}
            y={inset}
            width={size.width - 2 * inset}
            height={size.height - 2 * inset}
            fill="none"
            stroke="#b8844d"
            strokeWidth={0.65 / scale}
            strokeDasharray={`${4 / scale} ${3 / scale}`}
            opacity=".65"
          />
          {calibrating && geometry && (
            <g stroke="#258b70" strokeWidth={0.6 / scale} fill="none">
              {geometry.columns.map((x, i) => (
                <line
                  key={"c" + i}
                  x1={x}
                  x2={x}
                  y1={geometry.headerTop}
                  y2={geometry.rows.at(-1)?.bottom}
                />
              ))}
              {geometry.rows.map((r) => (
                <line
                  key={"r" + r.id}
                  x1={geometry.columns[0]}
                  x2={geometry.columns.at(-1)}
                  y1={r.top}
                  y2={r.top}
                />
              ))}
            </g>
          )}
          {points.map((p, i) => (
            <g key={i}>
              <circle cx={p.x} cy={p.y} r={4 / scale} fill="#c66536" />
              <text
                x={p.x + 7 / scale}
                y={p.y - 6 / scale}
                fontSize={12 / scale}
                fill="#ac4b25"
              >
                {i + 1}
              </text>
            </g>
          ))}
        </svg>
        {(loading || updating) && (
          <div className="pdf-render-status" role="status">
            {updating ? "Обновляем записи…" : "Отрисовка…"}
          </div>
        )}
        <div
          className="pdf-minimap"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            const r = e.currentTarget.getBoundingClientRect();
            setTarget(null);
            setCenter({
              x: ((e.clientX - r.left) * size.width) / r.width,
              y: ((e.clientY - r.top) * size.height) / r.height,
            });
          }}
          aria-label="Навигатор страницы"
        >
          <canvas ref={mini} />
          <svg viewBox={`0 0 ${size.width} ${size.height}`}>
            <rect
              x={Math.max(0, center.x - box.width / (2 * scale))}
              y={Math.max(0, center.y - box.height / (2 * scale))}
              width={Math.min(size.width, box.width / scale)}
              height={Math.min(size.height, box.height / scale)}
              fill="#5d8a5e22"
              stroke="#3b754a"
              strokeWidth="6"
            />
          </svg>
        </div>
      </div>
      <div className="pdf-help">
        {calibrating
          ? "Нажмите на страницу, чтобы указать точку."
          : "Тяните страницу мышью. Колесо — перемещение, ⌘/Ctrl + колесо — масштаб."}
        <span>Масштаб печати не изменяется.</span>
      </div>
    </div>
  );
}
