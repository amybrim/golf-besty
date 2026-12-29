import { useEffect, useReducer, useRef, useState } from "react";
import {
  Eraser,
  Loader2,
  Maximize2,
  RotateCcw,
  Settings2,
  Square,
  StickyNote,
  Volume2,
  PenLine,
  ShieldCheck,
} from "lucide-react";
import InkCanvas from "@/components/InkCanvas";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
} from "@/components/ui/sheet";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { trpc } from "@/lib/trpc";
import { useNotepadVoice } from "@/hooks/useNotepadVoice";
import {
  clearUsage,
  emptyPad,
  loadNotes,
  loadPreferences,
  NOTEPAD_KEYS,
  padReducer,
  recordUsage,
  saveSpokenNote,
  storeJson,
  type NotepadPreferences,
  type UsageAction,
} from "@/lib/notepad";
import {
  createLocalRecognizer,
  recognizeLocally,
  type NativeRecognizer,
} from "@/lib/notepadRecognition";
import { toast } from "sonner";

export default function Notepad() {
  const [pad, dispatch] = useReducer(padReducer, emptyPad);
  const [preferences, setPreferences] = useState(loadPreferences);
  const prefsRef = useRef(preferences);
  prefsRef.current = preferences;
  const [notes, setNotes] = useState(loadNotes);
  const [drawing, setDrawing] = useState(false);
  const [reading, setReading] = useState(false);
  const [reader, setReader] = useState<"checking" | "local" | "web">(
    "checking"
  );
  const [readerError, setReaderError] = useState("");
  const [retry, setRetry] = useState(0);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [notesOpen, setNotesOpen] = useState(false);
  const [showMode, setShowMode] = useState(false);
  const [consentOpen, setConsentOpen] = useState(false);
  const [keyboardInset, setKeyboardInset] = useState(0);
  const native = useRef<NativeRecognizer | null>(null);
  const size = useRef({ width: 1, height: 1 });
  const sequence = useRef(0);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const recognize = trpc.notepad.recognize.useMutation();
  const recognizeRef = useRef(recognize.mutateAsync);
  recognizeRef.current = recognize.mutateAsync;
  const voice = useNotepadVoice();
  const analytics = trpc.analytics.log.useMutation();
  const analyticsRef = useRef(analytics.mutate);
  analyticsRef.current = analytics.mutate;

  const usage = (action: UsageAction) => {
    recordUsage(action, prefsRef.current.usage);
    if (prefsRef.current.usage && prefsRef.current.shareUsage)
      analyticsRef.current({ event: `notepad_${action}`, page: "/notepad" });
  };
  const updatePreferences = (patch: Partial<NotepadPreferences>) => {
    const next = { ...prefsRef.current, ...patch };
    if (patch.usage === false) next.shareUsage = false;
    prefsRef.current = next;
    if (patch.onlineReading === false) {
      sequence.current++;
      setReading(false);
    }
    if (patch.usage === false) clearUsage();
    if (patch.usage === true && !preferences.usage) usage("session");
    setPreferences(next);
    if (!storeJson(NOTEPAD_KEYS.preferences, next))
      toast("Settings work now, but this browser cannot save them.");
  };

  useEffect(() => {
    let disposed = false;
    void createLocalRecognizer().then(recognizer => {
      if (disposed) {
        recognizer?.finish();
        return;
      }
      native.current = recognizer;
      setReader(recognizer ? "local" : "web");
    });
    usage("session");
    return () => {
      disposed = true;
      sequence.current++;
      native.current?.finish();
      native.current = null;
    };
  }, []);
  useEffect(() => {
    const el = textarea.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 108)}px`;
  }, [pad.message]);

  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const resize = () =>
      setKeyboardInset(
        viewport.scale === 1
          ? Math.max(
              0,
              window.innerHeight - viewport.height - viewport.offsetTop
            )
          : 0
      );
    resize();
    viewport.addEventListener("resize", resize);
    viewport.addEventListener("scroll", resize);
    return () => {
      viewport.removeEventListener("resize", resize);
      viewport.removeEventListener("scroll", resize);
    };
  }, []);

  // A new stroke, permission change, Undo, Erase, or pen-down invalidates old replies.
  useEffect(() => {
    const ticket = ++sequence.current;
    setReading(false);
    setReaderError("");
    if (!pad.strokes.length || drawing || reader === "checking") return;
    if (reader === "web" && !preferences.onlineReading) return;
    const timer = setTimeout(async () => {
      if (ticket !== sequence.current) return;
      setReading(true);
      try {
        const candidates =
          reader === "local" && native.current
            ? await recognizeLocally(native.current, pad.strokes)
            : (
                await recognizeRef.current({
                  strokes: pad.strokes,
                  ...size.current,
                  cloudConsent: true,
                })
              ).candidates;
        if (
          ticket !== sequence.current ||
          (reader === "web" && !prefsRef.current.onlineReading)
        )
          return;
        dispatch({ type: "recognised", candidates });
        usage("recognition_success");
        if (!candidates.length)
          setReaderError(
            "No words yet. Try larger letters, or type your message above."
          );
      } catch {
        if (ticket !== sequence.current) return;
        usage("recognition_error");
        setReaderError(
          reader === "local"
            ? "The on-device reader could not read this note. You can type above."
            : "The online reader is unavailable. Your writing is safe here. Try again, or type above."
        );
      } finally {
        if (ticket === sequence.current) setReading(false);
      }
    }, 650);
    return () => {
      clearTimeout(timer);
      if (sequence.current === ticket) sequence.current++;
    };
  }, [pad.strokes, drawing, reader, preferences.onlineReading, retry]);

  useEffect(() => {
    if (
      !preferences.prefetch ||
      preferences.voice !== "wally" ||
      !pad.message.trim() ||
      drawing ||
      reading
    )
      return;
    const timer = setTimeout(() => voice.prefetch(pad.message), 900);
    return () => clearTimeout(timer);
  }, [
    pad.message,
    preferences.prefetch,
    preferences.voice,
    drawing,
    reading,
    voice.prefetch,
  ]);

  const speakText = (text: string, source: "speak" | "replay" = "speak") => {
    if (!text.trim()) return;
    usage(source);
    void voice.speak(text, {
      voice: preferences.voice,
      rate: preferences.rate,
      onStarted: () => {
        const result = saveSpokenNote(text);
        setNotes(result.notes);
        if (!result.saved)
          toast("Spoken, but this browser could not save your note.");
      },
    });
  };
  const invalidate = () => {
    sequence.current++;
    setReading(false);
    setReaderError("");
  };
  const useCandidate = (message: string, fresh = false) => {
    dispatch({ type: "candidate", message, fresh });
    usage(fresh ? "new_writing" : "alternative");
  };
  const show = () => {
    if (!pad.message.trim()) return;
    setShowMode(true);
    usage("show");
    speakText(pad.message);
  };
  const newWriting =
    pad.protectedEdit && pad.candidates[0] && pad.candidates[0] !== pad.message;
  const status = reading
    ? "reading…"
    : reader === "checking"
      ? "Checking reader…"
      : reader === "local"
        ? "On-device reader"
        : preferences.onlineReading
          ? "Online test reader"
          : "Online reading off";
  const disabledSpeak = !pad.message.trim();
  const dockClass =
    "flex flex-col items-center justify-center gap-1 rounded-xl border border-border bg-white text-green-deep shadow-sm disabled:opacity-35 focus-visible:outline-2 focus-visible:outline-brass";

  return (
    <section
      className="notepad-screen fixed inset-x-0 top-14 bottom-0 z-10 bg-cream lg:left-64 lg:top-0"
      style={{ bottom: keyboardInset }}
      aria-label="Wally Notepad"
    >
      <div className="mx-auto flex h-full max-w-6xl flex-col gap-2 px-3 pt-3 sm:px-6 sm:pt-5 lg:px-8 lg:pt-7">
        <div className="notepad-body flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto">
          <header className="flex shrink-0 items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="hidden h-11 w-11 items-center justify-center rounded-full brass-badge sm:flex">
                <PenLine size={23} />
              </div>
              <div>
                <h1 className="text-2xl font-serif sm:text-3xl">Notepad</h1>
                <p className="text-sm text-muted-foreground">
                  Ready when you are.
                </p>
              </div>
            </div>
            <button
              onClick={() => setSettingsOpen(true)}
              aria-label="Notepad settings"
              className="flex h-11 w-11 items-center justify-center rounded-full border border-border bg-white hover:border-brass"
            >
              <Settings2 size={20} />
            </button>
          </header>

          <div className="shrink-0">
            <div className="mb-1 flex items-center justify-between gap-2 text-xs text-muted-foreground">
              <label htmlFor="notepad-message" className="font-semibold">
                Your words · tap to correct
              </label>
              <span
                role="status"
                aria-live="polite"
                className="flex items-center gap-1.5 whitespace-nowrap"
              >
                {reading && <Loader2 size={13} className="animate-spin" />}
                {status}
              </span>
            </div>
            <textarea
              id="notepad-message"
              ref={textarea}
              rows={1}
              maxLength={2500}
              value={pad.message}
              onChange={e => {
                dispatch({ type: "edit", message: e.target.value });
                usage("type");
              }}
              placeholder="Your words will appear here…"
              className="block min-h-14 max-h-[108px] w-full resize-none rounded-xl border-2 border-green-deep/20 bg-white px-3 py-2 text-[22px] font-semibold leading-[30px] outline-none focus:border-brass sm:text-2xl"
            />
            {(newWriting || pad.candidates.length > 1) && (
              <div
                className="mt-2 flex items-center gap-2 overflow-x-auto pb-1"
                aria-label="Alternative guesses"
              >
                <span className="shrink-0 text-xs text-muted-foreground">
                  Wally also heard…
                </span>
                {newWriting && (
                  <button
                    className="shrink-0 rounded-full border border-brass bg-brass/20 px-3 py-2 text-sm font-semibold"
                    onClick={() => useCandidate(pad.candidates[0], true)}
                  >
                    Use new writing: {pad.candidates[0]}
                  </button>
                )}
                {pad.candidates.slice(1, 6).map(candidate => (
                  <button
                    key={candidate}
                    className="shrink-0 rounded-full border border-border bg-white px-3 py-2 text-sm hover:border-brass"
                    onClick={() => useCandidate(candidate)}
                  >
                    {candidate}
                  </button>
                ))}
              </div>
            )}
          </div>

          {reader === "web" && !preferences.onlineReading && (
            <div className="flex shrink-0 items-center justify-between gap-2 rounded-xl border border-brass/30 bg-brass/10 px-3 py-2">
              <p className="text-xs leading-relaxed text-green-deep">
                Write here or type above. Online reading needs your permission.
              </p>
              <button
                onClick={() => setConsentOpen(true)}
                className="shrink-0 rounded-lg bg-green-deep px-3 py-2 text-xs font-bold text-cream"
              >
                Set up reader
              </button>
            </div>
          )}
          {readerError && (
            <div
              role="alert"
              className="flex shrink-0 items-center gap-2 rounded-lg bg-white px-3 py-2 text-xs"
            >
              <p className="flex-1">{readerError}</p>
              <button
                onClick={() => setRetry(n => n + 1)}
                className="shrink-0 rounded-lg border border-border px-3 py-2 font-bold"
              >
                Try again
              </button>
            </div>
          )}

          <div
            className="notepad-paper relative min-h-[100px] flex-1 overflow-hidden rounded-2xl border border-green-deep/25 bg-white shadow-[3px_4px_0_rgba(184,150,12,0.22)]"
            style={{
              backgroundImage:
                "repeating-linear-gradient(to bottom, transparent 0px, transparent 43px, #dbe4df 44px, transparent 45px)",
              backgroundPosition: "0 10px",
            }}
          >
            <div className="pointer-events-none absolute bottom-0 left-7 top-0 border-l border-[#d79f90]/35" />
            <InkCanvas
              strokes={pad.strokes}
              inputMode={preferences.inputMode}
              resetKey={pad.resetKey}
              onDrawingChange={active => {
                if (active) invalidate();
                setDrawing(active);
              }}
              onStrokeComplete={stroke => {
                if (
                  pad.strokes.length >= 100 ||
                  pad.strokes.reduce((n, s) => n + s.length, 0) +
                    stroke.length >
                    10000
                ) {
                  toast(
                    "This pad is full. Speak or save the note, then Erase to start another."
                  );
                  return;
                }
                dispatch({ type: "stroke", stroke });
                usage("write");
              }}
              onSizeChange={(width, height) => {
                size.current = {
                  width: Math.max(size.current.width, width),
                  height: Math.max(size.current.height, height),
                };
              }}
            />
            {!pad.strokes.length && !drawing && (
              <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-3 text-center text-green-deep/35">
                <PenLine size={32} strokeWidth={1.5} />
                <p className="font-serif text-2xl italic">
                  Write here, like a note.
                </p>
                <p className="text-xs">
                  {preferences.inputMode === "pen"
                    ? "Stylus mode · touch ignored"
                    : "Use your finger or a stylus"}
                </p>
              </div>
            )}
          </div>
        </div>

        <footer className="shrink-0 pt-1 pb-[max(12px,env(safe-area-inset-bottom))]">
          <div
            data-testid="notepad-dock"
            className="grid h-16 grid-cols-[40px_40px_40px_minmax(96px,1fr)_40px] gap-1.5 sm:h-[72px] sm:grid-cols-[80px_80px_80px_minmax(120px,1fr)_80px] sm:gap-3"
          >
            <button
              className={dockClass}
              aria-label="Undo last stroke"
              disabled={!pad.strokes.length && !drawing}
              onClick={() => {
                invalidate();
                dispatch({ type: "undo" });
              }}
            >
              <RotateCcw size={20} />
              <span className="text-[10px] sm:text-xs">Undo</span>
            </button>
            <button
              className={dockClass}
              aria-label="Erase pad and message"
              onClick={() => {
                invalidate();
                voice.stop();
                dispatch({ type: "erase" });
                setDrawing(false);
              }}
            >
              <Eraser size={20} />
              <span className="text-[10px] sm:text-xs">Erase</span>
            </button>
            <button
              className={`${dockClass} relative`}
              aria-label={`Quick notes, ${notes.length} saved`}
              onClick={() => setNotesOpen(true)}
            >
              <StickyNote size={20} />
              <span className="text-[10px] sm:text-xs">Notes</span>
              {notes.length > 0 && (
                <span className="absolute -right-1 -top-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-brass px-1 text-[11px] font-bold">
                  {notes.length}
                </span>
              )}
            </button>
            <button
              data-testid="notepad-speak"
              onClick={() =>
                voice.speaking ? voice.stop() : speakText(pad.message)
              }
              disabled={!voice.speaking && disabledSpeak}
              className={`flex min-w-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl px-2 text-lg font-bold shadow-[0_3px_0_#b84338] disabled:opacity-40 sm:text-2xl ${voice.speaking ? "bg-green-deep text-white" : "bg-[#d95143] text-white"}`}
            >
              {voice.speaking ? (
                <Square size={19} className="shrink-0 fill-current" />
              ) : (
                <Volume2 size={21} className="shrink-0" />
              )}
              {voice.speaking ? "Stop" : "Speak"}
            </button>
            <button
              className={`${dockClass} !bg-green-deep !text-cream`}
              aria-label="Show full screen"
              disabled={disabledSpeak}
              onClick={show}
            >
              <Maximize2 size={20} />
              <span className="text-[10px] sm:text-xs">Show</span>
            </button>
          </div>
        </footer>
      </div>

      <Sheet open={notesOpen} onOpenChange={setNotesOpen}>
        <SheetContent
          side="bottom"
          className="max-h-[75dvh] overflow-y-auto rounded-t-3xl px-5 pb-[max(24px,env(safe-area-inset-bottom))]"
        >
          <SheetHeader>
            <SheetTitle>Quick notes</SheetTitle>
            <SheetDescription>
              Your latest 12 spoken notes, saved on this device.
            </SheetDescription>
          </SheetHeader>
          {!notes.length ? (
            <p className="py-5 text-sm text-muted-foreground">
              When you speak a note, it will be here for next time.
            </p>
          ) : (
            <div className="space-y-2">
              {notes.map(note => (
                <button
                  key={note.id}
                  className="flex w-full items-center gap-3 rounded-xl border border-border bg-white px-4 py-4 text-left text-lg font-semibold"
                  onClick={() => {
                    useCandidate(note.text);
                    setNotesOpen(false);
                    speakText(note.text, "replay");
                  }}
                >
                  <Volume2 size={20} className="shrink-0 text-brass-dark" />
                  {note.text}
                </button>
              ))}
            </div>
          )}
        </SheetContent>
      </Sheet>

      <Sheet open={settingsOpen} onOpenChange={setSettingsOpen}>
        <SheetContent
          side="bottom"
          className="max-h-[85dvh] overflow-y-auto rounded-t-3xl px-5 pb-8"
        >
          <SheetHeader>
            <SheetTitle>Notepad settings</SheetTitle>
            <SheetDescription>
              Your choices apply to Notepad only.
            </SheetDescription>
          </SheetHeader>
          <div className="mx-auto w-full max-w-xl space-y-5">
            <div>
              <label
                htmlFor="notepad-voice"
                className="block text-sm font-bold"
              >
                Speaking voice
              </label>
              <select
                id="notepad-voice"
                className="mt-2 w-full rounded-xl border border-border bg-white p-3 text-base"
                value={preferences.voice}
                onChange={e => {
                  voice.stop();
                  updatePreferences({ voice: e.target.value });
                  usage(
                    e.target.value === "wally" ? "voice_wally" : "voice_device"
                  );
                }}
              >
                <option value="wally">Wally · Brian (ElevenLabs)</option>
                {voice.voices.map(v => (
                  <option key={v.voiceURI} value={v.voiceURI}>
                    {v.name} · {v.lang}
                    {v.localService ? " · device" : " · online"}
                  </option>
                ))}
              </select>
              <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
                Brian is Wally’s existing voice. Speaking sends your words to
                ElevenLabs. Other voices are optional and may sound different;
                some device voices also need internet.
              </p>
            </div>
            <button
              className="rounded-xl border border-border bg-white px-4 py-3 text-sm font-bold"
              onClick={() => {
                voice.stop();
                updatePreferences({ voice: "wally", rate: 1 });
                usage("voice_wally");
                toast("Matched Wally’s Brian voice and normal speed.");
              }}
            >
              Match Wally’s voice
            </button>
            <label className="block text-sm font-bold">
              Speaking speed · {preferences.rate.toFixed(2)}×
              <input
                aria-label="Speaking speed"
                className="mt-3 w-full accent-[#d95143]"
                type="range"
                min="0.5"
                max="1.5"
                step="0.05"
                value={preferences.rate}
                onChange={e =>
                  updatePreferences({ rate: Number(e.target.value) })
                }
              />
            </label>
            <button
              className="rounded-xl border border-brass bg-brass/15 px-4 py-3 text-sm font-bold"
              onClick={() =>
                void voice.speak("Hi, I’m Wally. Ready when you are.", {
                  voice: preferences.voice,
                  rate: preferences.rate,
                })
              }
            >
              Hear this voice
            </button>
            <label className="flex items-start gap-3 text-sm">
              <input
                type="checkbox"
                className="mt-1 h-5 w-5 shrink-0 accent-green-deep"
                checked={preferences.inputMode === "pen"}
                onChange={e => {
                  invalidate();
                  dispatch({ type: "erase" });
                  setDrawing(false);
                  updatePreferences({
                    inputMode: e.target.checked ? "pen" : "finger",
                  });
                }}
              />
              <span>
                <strong>Stylus only</strong>
                <br />
                <span className="text-muted-foreground">
                  Ignore touch from your hand. Switching clears the current pad.
                </span>
              </span>
            </label>
            <div className="border-t border-border pt-4">
              <p className="mb-2 flex items-center gap-2 text-sm font-bold">
                <ShieldCheck size={18} /> Handwriting reader
              </p>
              <p className="text-xs leading-relaxed text-muted-foreground">
                {reader === "local"
                  ? "On-device browser recognition is available. Your handwriting stays on this device."
                  : "This web version can use Google Input Tools’ experimental online reader. Handwriting leaves your device and goes to Google. Native offline ML Kit needs a future phone-app integration."}
              </p>
              {reader !== "local" && (
                <button
                  className="mt-3 rounded-xl border border-border px-4 py-3 text-sm font-bold"
                  onClick={() =>
                    preferences.onlineReading
                      ? updatePreferences({ onlineReading: false })
                      : setConsentOpen(true)
                  }
                >
                  {preferences.onlineReading
                    ? "Turn off online reading"
                    : "Review online reading permission"}
                </button>
              )}
            </div>
            <label className="flex items-start gap-3 text-sm">
              <input
                type="checkbox"
                className="mt-1 h-5 w-5 shrink-0 accent-green-deep"
                checked={preferences.prefetch}
                onChange={e =>
                  updatePreferences({ prefetch: e.target.checked })
                }
              />
              <span>
                <strong>Prepare Brian’s voice before Speak</strong>
                <br />
                <span className="text-muted-foreground">
                  Sends your current message to ElevenLabs after you pause, even
                  before you press Speak. May use voice credits. Off by default.
                </span>
              </span>
            </label>
            <label className="flex items-start gap-3 text-sm">
              <input
                type="checkbox"
                className="mt-1 h-5 w-5 shrink-0 accent-green-deep"
                checked={preferences.usage}
                onChange={e => updatePreferences({ usage: e.target.checked })}
              />
              <span>
                <strong>Keep usage counts on this device</strong>
                <br />
                <span className="text-muted-foreground">
                  Count write/type/tap, corrections, Speak, Show and voice
                  choices. No handwriting, message text or correction words.
                  Turning this off deletes local counts and stops sharing.
                </span>
              </span>
            </label>
            <label className="flex items-start gap-3 text-sm">
              <input
                type="checkbox"
                className="mt-1 h-5 w-5 shrink-0 accent-green-deep disabled:opacity-30"
                disabled={!preferences.usage}
                checked={preferences.shareUsage}
                onChange={e =>
                  updatePreferences({ shareUsage: e.target.checked })
                }
              />
              <span>
                <strong>Share future button-use counts with Amy</strong>
                <br />
                <span className="text-muted-foreground">
                  Optional. Sends action names to Amy’s dashboard, without your
                  name, device ID, words or handwriting. Already-shared counts
                  stay there when turned off. No handwriting training.
                </span>
              </span>
            </label>
            <p className="text-xs text-muted-foreground">
              Notes and Notepad chat history stay on this device. Clearing
              browser data removes them. This version does not learn your
              handwriting yet.
            </p>
          </div>
        </SheetContent>
      </Sheet>

      <Dialog open={consentOpen} onOpenChange={setConsentOpen}>
        <DialogContent>
          <DialogTitle>Allow online handwriting reading?</DialogTitle>
          <DialogDescription>
            Your handwriting will be sent through Wally’s server to Google Input
            Tools to turn it into words. This is an experimental online reader,
            not offline ML Kit. Avoid sensitive notes while testing. You can
            turn it off in Notepad settings. Usage counts are a separate,
            optional choice.
          </DialogDescription>
          <div className="flex flex-wrap gap-3">
            <button
              className="rounded-xl bg-green-deep px-4 py-3 text-sm font-bold text-cream"
              onClick={() => {
                updatePreferences({ onlineReading: true });
                setConsentOpen(false);
              }}
            >
              Allow online reading
            </button>
            <button
              className="rounded-xl border border-border px-4 py-3 text-sm"
              onClick={() => setConsentOpen(false)}
            >
              Keep reading off
            </button>
          </div>
        </DialogContent>
      </Dialog>
      <Dialog
        open={showMode}
        onOpenChange={open => {
          setShowMode(open);
          if (!open) voice.stop();
        }}
      >
        <DialogContent className="!fixed !inset-0 !left-0 !top-0 !flex !h-[100dvh] !w-full !max-w-none !translate-x-0 !translate-y-0 !flex-col !rounded-none !border-0 bg-cream p-5 sm:p-8">
          <DialogTitle className="shrink-0 font-serif text-2xl">
            Your words
          </DialogTitle>
          <DialogDescription className="sr-only">
            Large message display. Replay below or close to return to Notepad.
          </DialogDescription>
          <div className="flex min-h-0 flex-1 items-center justify-center overflow-y-auto py-8">
            <p className="max-w-5xl break-words text-center font-serif text-[clamp(2.5rem,8vw,6.5rem)] font-bold leading-tight">
              {pad.message}
            </p>
          </div>
          <button
            className="mb-[env(safe-area-inset-bottom)] flex min-h-16 shrink-0 items-center justify-center gap-3 rounded-xl bg-[#d95143] px-5 py-4 text-xl font-bold text-white"
            onClick={() =>
              voice.speaking ? voice.stop() : speakText(pad.message, "replay")
            }
          >
            {voice.speaking ? <Square size={22} /> : <Volume2 size={24} />}
            {voice.speaking ? "Stop" : "Say it again"}
          </button>
        </DialogContent>
      </Dialog>
    </section>
  );
}
