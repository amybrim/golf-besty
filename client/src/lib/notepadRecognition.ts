import type { Stroke } from "@/components/InkCanvas";

type NativeStroke = { addPoint(point: { x: number; y: number; t: number }): void };
type NativeDrawing = { addStroke(stroke: NativeStroke): void; getPrediction(): Promise<{ text: string }[]>; clear(): void };
export type NativeRecognizer = { startDrawing(hints: { recognitionType: string; alternatives: number }): NativeDrawing; finish(): void };
type NativeNavigator = Navigator & { createHandwritingRecognizer?: (constraints: { languages: string[] }) => Promise<NativeRecognizer> };
export async function createLocalRecognizer(): Promise<NativeRecognizer | null> {
  const nav = navigator as NativeNavigator;
  if (!nav.createHandwritingRecognizer || !("HandwritingStroke" in window)) return null;
  try { return await nav.createHandwritingRecognizer({ languages: ["en"] }); } catch { return null; }
}
export async function recognizeLocally(recognizer: NativeRecognizer, strokes: Stroke[]): Promise<string[]> {
  const StrokeConstructor = (window as unknown as { HandwritingStroke: new () => NativeStroke }).HandwritingStroke;
  const drawing = recognizer.startDrawing({ recognitionType: "text", alternatives: 5 });
  const t0 = strokes[0]?.[0]?.t || 0;
  try {
    for (const points of strokes) {
      const stroke = new StrokeConstructor();
      points.forEach(p => stroke.addPoint({ ...p, t: Math.max(0, p.t - t0) }));
      drawing.addStroke(stroke);
    }
    return (await drawing.getPrediction()).map(p => p.text).filter(Boolean).slice(0, 6);
  } finally { drawing.clear(); }
}
