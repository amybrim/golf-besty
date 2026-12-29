import {
  useLayoutEffect,
  useRef,
  type PointerEvent as ReactPointerEvent,
} from "react";

export interface Point {
  x: number;
  y: number;
  t: number;
}

export type Stroke = Point[];

export interface InkCanvasProps {
  strokes: Stroke[];
  onStrokeComplete: (stroke: Stroke) => void;
  onSizeChange: (width: number, height: number) => void;
  onDrawingChange?: (drawing: boolean) => void;
  className?: string;
  inputMode?: "finger" | "pen";
  resetKey?: number;
}

// Wally's --color-green-deep, not the reference app's purple ink.
const INK = "oklch(28% 0.08 155)";
const LINE_WIDTH = 4.5;
const MAX_POINTS = 1000;
const SAMPLE_DISTANCE = 0.75;

interface ActiveStroke {
  pointerId: number;
  pointerType: string;
  captured: boolean;
  points: Stroke;
}

function isPalm(event: Pick<PointerEvent, "pointerType" | "width" | "height">) {
  // Browser-reported touch ellipses are only a heuristic, not native palm rejection.
  return (
    event.pointerType === "touch" &&
    (event.width > 40 ||
      event.height > 40 ||
      (Math.PI * event.width * event.height) / 4 > 900)
  );
}

function paintStroke(context: CanvasRenderingContext2D, stroke: Stroke) {
  if (!stroke.length) return;
  context.beginPath();
  if (stroke.length === 1) {
    context.arc(stroke[0].x, stroke[0].y, LINE_WIDTH / 2, 0, Math.PI * 2);
    context.fill();
    return;
  }
  context.moveTo(stroke[0].x, stroke[0].y);
  for (let index = 1; index < stroke.length; index++) {
    const previous = stroke[index - 1];
    const point = stroke[index];
    context.quadraticCurveTo(
      previous.x,
      previous.y,
      (previous.x + point.x) / 2,
      (previous.y + point.y) / 2
    );
  }
  const last = stroke[stroke.length - 1];
  context.lineTo(last.x, last.y);
  context.stroke();
}

/**
 * Place inside a position:relative parent with a nonzero width and height.
 * Coordinates remain in CSS pixels on resize; existing ink is never rescaled.
 * The parent owns paper/rules, committed strokes, Undo, and Erase.
 */
export default function InkCanvas({
  strokes,
  onStrokeComplete,
  onSizeChange,
  onDrawingChange,
  className,
  inputMode = "finger",
  resetKey,
}: InkCanvasProps) {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sizeRef = useRef({ width: 0, height: 0 });
  const activeRef = useRef<ActiveStroke | null>(null);
  const strokesRef = useRef(strokes);
  const completeRef = useRef(onStrokeComplete);
  const sizeCallbackRef = useRef(onSizeChange);
  const drawingCallbackRef = useRef(onDrawingChange);
  strokesRef.current = strokes;
  completeRef.current = onStrokeComplete;
  sizeCallbackRef.current = onSizeChange;
  drawingCallbackRef.current = onDrawingChange;

  function redraw() {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return;
    // Clear the whole backing store, even after a device pixel ratio change.
    context.save();
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.restore();
    context.strokeStyle = INK;
    context.fillStyle = INK;
    context.lineWidth = LINE_WIDTH;
    context.lineCap = "round";
    context.lineJoin = "round";
    for (const stroke of strokesRef.current) paintStroke(context, stroke);
    if (activeRef.current) paintStroke(context, activeRef.current.points);
  }

  function releaseCapture(active: ActiveStroke) {
    const canvas = canvasRef.current;
    if (!active.captured || !canvas) return;
    try {
      if (canvas.hasPointerCapture(active.pointerId)) {
        canvas.releasePointerCapture(active.pointerId);
      }
    } catch {
      // Capture may already have been released by the browser or a WebView.
    }
  }

  function cancelStroke() {
    const active = activeRef.current;
    if (!active) return;
    // Clear ownership before release: a resulting lostpointercapture is harmless.
    activeRef.current = null;
    releaseCapture(active);
    drawingCallbackRef.current?.(false);
    redraw();
  }

  useLayoutEffect(() => {
    const wrapper = wrapperRef.current;
    const canvas = canvasRef.current;
    if (!wrapper || !canvas) return;
    const resize = () => {
      const { width, height } = wrapper.getBoundingClientRect();
      // Hidden/unlaid-out parents must not overwrite a useful size with zero.
      if (width <= 0 || height <= 0) return;
      const previous = sizeRef.current;
      const sizeChanged =
        width !== previous.width || height !== previous.height;
      sizeRef.current = { width, height };
      const ratio = Math.min(Math.max(window.devicePixelRatio || 1, 1), 3);
      const backingWidth = Math.max(1, Math.round(width * ratio));
      const backingHeight = Math.max(1, Math.round(height * ratio));
      if (canvas.width !== backingWidth) canvas.width = backingWidth;
      if (canvas.height !== backingHeight) canvas.height = backingHeight;
      const context = canvas.getContext("2d");
      context?.setTransform(
        canvas.width / width,
        0,
        0,
        canvas.height / height,
        0,
        0
      );
      redraw();
      if (sizeChanged) sizeCallbackRef.current(width, height);
    };
    resize();
    const observer =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(resize);
    observer?.observe(wrapper);
    // Also covers DPR changes; window resize is the older-WebView fallback.
    window.addEventListener("resize", resize);
    window.addEventListener("blur", cancelStroke);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", resize);
      window.removeEventListener("blur", cancelStroke);
      cancelStroke();
    };
    // The effect reads current props exclusively through refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useLayoutEffect(() => {
    redraw();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [strokes]);

  useLayoutEffect(() => {
    cancelStroke();
    // A reset/mode change abandons only pending ink, never committed strokes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resetKey, inputMode]);

  function localPoint(
    event: Pick<PointerEvent, "clientX" | "clientY" | "timeStamp">
  ): Point | null {
    const rectangle = canvasRef.current?.getBoundingClientRect();
    const { width, height } = sizeRef.current;
    if (
      !rectangle ||
      rectangle.width <= 0 ||
      rectangle.height <= 0 ||
      width <= 0 ||
      height <= 0
    ) {
      return null;
    }
    const x = ((event.clientX - rectangle.left) * width) / rectangle.width;
    const y = ((event.clientY - rectangle.top) * height) / rectangle.height;
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    const time =
      Number.isFinite(event.timeStamp) && event.timeStamp >= 0
        ? event.timeStamp
        : performance.now();
    return {
      x: Math.min(width, Math.max(0, x)),
      y: Math.min(height, Math.max(0, y)),
      t: Math.max(activeRef.current?.points.at(-1)?.t ?? 0, time),
    };
  }

  function appendPoint(point: Point, terminal = false) {
    const active = activeRef.current;
    if (!active) return;
    const points = active.points;
    const last = points[points.length - 1];
    const distance = Math.hypot(point.x - last.x, point.y - last.y);
    if (distance === 0 || (!terminal && distance < SAMPLE_DISTANCE)) return;
    if (points.length >= MAX_POINTS) {
      // Keep the beginning and endpoint while sampling the whole path, rather
      // than freezing/truncating the tail of a long stroke at the point limit.
      const sampled = points.filter((_, index) => index % 2 === 0);
      if (sampled[sampled.length - 1] !== last) sampled.push(last);
      active.points = sampled;
    }
    active.points.push(point);
  }

  function startStroke(event: ReactPointerEvent<HTMLCanvasElement>) {
    if (activeRef.current || !event.isPrimary || isPalm(event)) return;
    if (inputMode === "pen" && event.pointerType === "touch") return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    const point = localPoint(event);
    if (!point) return;
    event.preventDefault();
    const active: ActiveStroke = {
      pointerId: event.pointerId,
      pointerType: event.pointerType,
      captured: false,
      points: [point],
    };
    activeRef.current = active;
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
      active.captured = event.currentTarget.hasPointerCapture(event.pointerId);
    } catch {
      // pointerleave completes a stroke when capture is unavailable.
    }
    drawingCallbackRef.current?.(true);
    redraw();
  }

  function moveStroke(event: ReactPointerEvent<HTMLCanvasElement>) {
    const active = activeRef.current;
    if (
      !active ||
      event.pointerId !== active.pointerId ||
      event.pointerType !== active.pointerType
    )
      return;
    if (isPalm(event)) {
      cancelStroke();
      return;
    }
    event.preventDefault();
    let samples: PointerEvent[] = [];
    try {
      samples = event.nativeEvent.getCoalescedEvents?.() ?? [];
    } catch {
      // Some WebViews expose the method but cannot supply coalesced samples.
    }
    for (const sample of samples) {
      if (sample.pointerId !== active.pointerId || isPalm(sample)) continue;
      const point = localPoint(sample);
      if (point) appendPoint(point);
    }
    // The dispatched endpoint need not be included in the coalesced batch.
    const point = localPoint(event);
    if (point) appendPoint(point);
    redraw();
  }

  function finishStroke(event: ReactPointerEvent<HTMLCanvasElement>) {
    const active = activeRef.current;
    if (
      !active ||
      event.pointerId !== active.pointerId ||
      event.pointerType !== active.pointerType
    )
      return;
    if (isPalm(event)) {
      cancelStroke();
      return;
    }
    event.preventDefault();
    const point = localPoint(event);
    if (point) appendPoint(point, true);
    const completed = active.points;
    activeRef.current = null;
    releaseCapture(active);
    drawingCallbackRef.current?.(false);
    completeRef.current(completed);
    redraw();
  }

  return (
    <div
      ref={wrapperRef}
      className={`touch-none select-none ${className ?? ""}`}
      style={{
        position: "absolute",
        inset: 0,
        overflow: "hidden",
        touchAction: "none",
        userSelect: "none",
      }}
    >
      <canvas
        ref={canvasRef}
        width={1}
        height={1}
        aria-label="Handwriting pad"
        className="absolute inset-0 h-full w-full cursor-crosshair touch-none"
        style={{
          position: "absolute",
          inset: 0,
          width: "100%",
          height: "100%",
          touchAction: "none",
        }}
        onContextMenu={event => event.preventDefault()}
        onPointerDown={startStroke}
        onPointerMove={moveStroke}
        onPointerUp={finishStroke}
        onPointerCancel={event => {
          if (event.pointerId === activeRef.current?.pointerId) cancelStroke();
        }}
        onLostPointerCapture={event => {
          if (event.pointerId === activeRef.current?.pointerId) cancelStroke();
        }}
        onPointerLeave={event => {
          if (activeRef.current && !activeRef.current.captured)
            finishStroke(event);
        }}
      />
    </div>
  );
}
