import { beforeEach, describe, expect, it } from "vitest";
import { addRecent, defaultPreferences, emptyPad, loadNotes, loadPreferences, NOTEPAD_KEYS, padReducer, polish, recordUsage, storeJson } from "../client/src/lib/notepad";
const storage = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", { value: { getItem: (k: string) => storage.get(k) || null, setItem: (k: string, v: string) => storage.set(k, v), removeItem: (k: string) => storage.delete(k) }, configurable: true });
beforeEach(() => storage.clear());
describe("Notepad message transitions", () => {
  it("polishes standalone i without altering other words", () => expect(polish("hi, i think ivy is fine")).toBe("Hi, I think ivy is fine"));
  it("does not overwrite a correction made while recognition was pending", () => {
    const edited = padReducer(emptyPad, { type: "edit", message: "Hi Amy" });
    const recognised = padReducer(edited, { type: "recognised", candidates: ["hi Annie", "hi Amy"] });
    expect(recognised.message).toBe("Hi Amy");
    expect(recognised.candidates).toEqual(["Hi Annie", "Hi Amy"]);
  });
  it("protects a tapped alternative from later whole-pad predictions", () => {
    const chosen = padReducer(emptyPad, { type: "candidate", message: "Hi Muse" });
    expect(padReducer(chosen, { type: "recognised", candidates: ["hi music"] }).message).toBe("Hi Muse");
  });
  it("allows explicitly accepting new writing to resume automatic recognition", () => {
    const accepted = padReducer(emptyPad, { type: "candidate", message: "hello", fresh: true });
    expect(padReducer(accepted, { type: "recognised", candidates: ["hello Amy"] }).message).toBe("Hello Amy");
  });
  it("undo removes only the last stroke and preserves manual text", () => {
    const state = { ...emptyPad, message: "My correction", protectedEdit: true, strokes: [[{ x: 1, y: 1, t: 1 }], [{ x: 2, y: 2, t: 2 }]] };
    expect(padReducer(state, { type: "undo" }).strokes).toHaveLength(1);
    expect(padReducer(state, { type: "undo" }).message).toBe("My correction");
  });
  it("erase clears the pad and invalidates active ink", () => {
    const erased = padReducer({ ...emptyPad, message: "hello", candidates: ["hello"], protectedEdit: true }, { type: "erase" });
    expect(erased).toEqual({ ...emptyPad, resetKey: 1 });
  });
});
describe("Notepad device privacy", () => {
  it("keeps exactly the last 12 distinct notes", () => {
    let notes: { id: string; text: string; at: number }[] = [];
    for (let i = 0; i < 15; i++) notes = addRecent(notes, { id: String(i), text: `note ${i}`, at: i });
    notes = addRecent(notes, { id: "again", text: "note 10", at: 20 });
    expect(notes).toHaveLength(12);
    expect(notes[0].text).toBe("note 10");
    expect(notes.filter(n => n.text === "note 10")).toHaveLength(1);
  });
  it("treats missing and malformed consent as off", () => {
    expect(loadPreferences()).toEqual(defaultPreferences);
    storeJson(NOTEPAD_KEYS.preferences, { onlineReading: "yes", usage: "true", rate: 50 });
    expect(loadPreferences().onlineReading).toBe(false);
    expect(loadPreferences().usage).toBe(false);
    expect(loadPreferences().rate).toBe(1.5);
  });
  it("rejects corrupt notes", () => {
    storeJson(NOTEPAD_KEYS.notes, [{ id: "1", text: "valid", at: 1 }, null, { text: "no date" }]);
    expect(loadNotes()).toHaveLength(1);
  });
  it("records counters only after permission and never text", () => {
    recordUsage("speak", false);
    expect(storage.has(NOTEPAD_KEYS.counters)).toBe(false);
    recordUsage("speak", true);
    expect(JSON.parse(storage.get(NOTEPAD_KEYS.counters)!)).toEqual({ speak: 1 });
  });
});
