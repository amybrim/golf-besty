import type { Stroke } from "@/components/InkCanvas";

export const NOTEPAD_KEYS = {
  notes: "wally.notepad.notes.v1",
  history: "wally.notepad.history.v1",
  preferences: "wally.notepad.preferences.v1",
  counters: "wally.notepad.counters.v1",
} as const;
export type SpokenNote = { id: string; text: string; at: number };
export type NotepadPreferences = {
  onlineReading: boolean;
  usage: boolean;
  shareUsage: boolean;
  prefetch: boolean;
  voice: string;
  rate: number;
  inputMode: "finger" | "pen";
};
export const defaultPreferences: NotepadPreferences = {
  onlineReading: false, usage: false, shareUsage: false, prefetch: false, voice: "wally", rate: 1, inputMode: "finger",
};
export function polish(text: string): string {
  const clean = text.trim().replace(/\bi\b/g, "I");
  return clean.charAt(0).toUpperCase() + clean.slice(1);
}
function readJson(key: string): unknown {
  try { return JSON.parse(localStorage.getItem(key) || "null"); } catch { return null; }
}
export function storeJson(key: string, value: unknown): boolean {
  try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; }
}
export function loadPreferences(): NotepadPreferences {
  const raw = readJson(NOTEPAD_KEYS.preferences);
  const p = (raw && typeof raw === "object" ? raw : {}) as Partial<NotepadPreferences>;
  return {
    onlineReading: p.onlineReading === true,
    usage: p.usage === true,
    shareUsage: p.usage === true && p.shareUsage === true,
    prefetch: p.prefetch === true,
    voice: typeof p.voice === "string" ? p.voice.slice(0, 200) : "wally",
    rate: typeof p.rate === "number" && Number.isFinite(p.rate) ? Math.max(0.5, Math.min(1.5, p.rate)) : 1,
    inputMode: p.inputMode === "pen" ? "pen" : "finger",
  };
}
export function loadNotes(key: string = NOTEPAD_KEYS.notes, max = 12): SpokenNote[] {
  const raw = readJson(key);
  if (!Array.isArray(raw)) return [];
  return raw.filter((n): n is SpokenNote => Boolean(n && typeof n === "object" &&
    typeof n.id === "string" && typeof n.text === "string" && n.text.trim() && n.text.length <= 2500 &&
    typeof n.at === "number" && Number.isFinite(n.at))).slice(0, max);
}
export function addRecent(notes: SpokenNote[], note: SpokenNote): SpokenNote[] {
  return [note, ...notes.filter(n => n.text !== note.text)].slice(0, 12);
}
export function saveSpokenNote(text: string): { notes: SpokenNote[]; saved: boolean } {
  const note = { id: crypto.randomUUID(), text: text.trim().slice(0, 2500), at: Date.now() };
  const notes = addRecent(loadNotes(), note);
  const history = [note, ...loadNotes(NOTEPAD_KEYS.history, 100)].slice(0, 100);
  const savedNotes = storeJson(NOTEPAD_KEYS.notes, notes);
  const savedHistory = storeJson(NOTEPAD_KEYS.history, history);
  window.dispatchEvent(new Event("wally-notepad-notes"));
  return { notes, saved: savedNotes && savedHistory };
}
export type UsageAction = "session" | "write" | "type" | "alternative" | "new_writing" |
  "recognition_success" | "recognition_error" | "speak" | "show" | "replay" | "voice_wally" | "voice_device";
export function recordUsage(action: UsageAction, enabled: boolean): void {
  if (!enabled) return;
  const raw = readJson(NOTEPAD_KEYS.counters);
  const counters: Record<string, number> = raw && typeof raw === "object" && !Array.isArray(raw)
    ? Object.fromEntries(Object.entries(raw).filter(([, v]) => typeof v === "number" && Number.isFinite(v))) : {};
  counters[action] = Math.min((counters[action] || 0) + 1, 1000000);
  storeJson(NOTEPAD_KEYS.counters, counters);
}
export function clearUsage(): void {
  try { localStorage.removeItem(NOTEPAD_KEYS.counters); } catch { /* unavailable */ }
}
export type PadState = { strokes: Stroke[]; message: string; candidates: string[]; protectedEdit: boolean; resetKey: number };
export const emptyPad: PadState = { strokes: [], message: "", candidates: [], protectedEdit: false, resetKey: 0 };
export type PadAction =
  | { type: "stroke"; stroke: Stroke }
  | { type: "edit"; message: string }
  | { type: "recognised"; candidates: string[] }
  | { type: "candidate"; message: string; fresh?: boolean }
  | { type: "undo" }
  | { type: "erase" };
export function padReducer(state: PadState, action: PadAction): PadState {
  switch (action.type) {
    case "stroke": return { ...state, strokes: [...state.strokes, action.stroke], candidates: [] };
    case "edit": return { ...state, message: action.message.slice(0, 2500), protectedEdit: true };
    case "recognised": {
      const candidates = Array.from(new Set(action.candidates.map(polish).filter(Boolean))).slice(0, 6);
      return { ...state, candidates, message: state.protectedEdit ? state.message : (candidates[0] || "") };
    }
    case "candidate": return { ...state, message: polish(action.message), protectedEdit: !action.fresh };
    case "undo": {
      const strokes = state.strokes.slice(0, -1);
      return { ...state, strokes, candidates: [], message: !strokes.length && !state.protectedEdit ? "" : state.message, resetKey: state.resetKey + 1 };
    }
    case "erase": return { ...emptyPad, resetKey: state.resetKey + 1 };
  }
}
