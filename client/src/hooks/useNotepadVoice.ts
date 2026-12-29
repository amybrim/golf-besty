import { useCallback, useEffect, useRef, useState } from "react";
import { trpc } from "@/lib/trpc";
import { toast } from "sonner";

export type DeviceVoice = { name: string; lang: string; voiceURI: string; localService: boolean; voice: SpeechSynthesisVoice };
type AudioResult = { audio: string; mimeType: string };
const cache = new Map<string, AudioResult>();
const pending = new Map<string, Promise<AudioResult>>();
const MAX_CACHE = 12;
const toPhonetic = (text: string) => text.replace(/Shaymis/gi, "Shay-miss");

export function useNotepadVoice() {
  const mutation = trpc.tts.speak.useMutation();
  const mutateRef = useRef(mutation.mutateAsync);
  mutateRef.current = mutation.mutateAsync;
  const sequence = useRef(0);
  const playing = useRef<HTMLAudioElement | null>(null);
  const objectUrl = useRef<string | null>(null);
  const [speaking, setSpeaking] = useState(false);
  const [voices, setVoices] = useState<DeviceVoice[]>([]);

  useEffect(() => {
    const synth = window.speechSynthesis;
    if (!synth) return;
    const collect = () => setVoices(synth.getVoices().map(voice => ({ name: voice.name, lang: voice.lang, voiceURI: voice.voiceURI, localService: voice.localService, voice })));
    collect();
    synth.addEventListener("voiceschanged", collect);
    const timer = setTimeout(collect, 1500);
    return () => { clearTimeout(timer); synth.removeEventListener("voiceschanged", collect); };
  }, []);

  const releaseAudio = useCallback(() => {
    if (playing.current) {
      playing.current.onended = null;
      playing.current.onerror = null;
      playing.current.pause();
      playing.current.removeAttribute("src");
      playing.current.load();
      playing.current = null;
    }
    if (objectUrl.current) { URL.revokeObjectURL(objectUrl.current); objectUrl.current = null; }
  }, []);
  const stop = useCallback(() => {
    sequence.current++;
    releaseAudio();
    window.speechSynthesis?.cancel();
    setSpeaking(false);
  }, [releaseAudio]);
  useEffect(() => () => { sequence.current++; releaseAudio(); window.speechSynthesis?.cancel(); }, [releaseAudio]);

  const getAudio = useCallback(async (text: string): Promise<AudioResult> => {
    const phonetic = toPhonetic(text);
    const hit = cache.get(phonetic);
    if (hit) return hit;
    const existing = pending.get(phonetic);
    if (existing) return existing;
    if (pending.size >= MAX_CACHE) throw new Error("Voice is busy");
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("Speech timed out")), 15000); });
    const task = Promise.race([mutateRef.current({ text: phonetic, profile: "wally", source: "notepad" }), deadline]).then(result => {
      cache.set(phonetic, result);
      while (cache.size > MAX_CACHE) cache.delete(cache.keys().next().value!);
      return result;
    });
    pending.set(phonetic, task);
    try { return await task; } finally {
      if (timer) clearTimeout(timer);
      if (pending.get(phonetic) === task) pending.delete(phonetic);
    }
  }, []);
  const prefetch = useCallback((text: string) => {
    if (text.trim()) void getAudio(text.trim()).catch(() => {});
  }, [getAudio]);

  const speak = useCallback(async (text: string, options: { voice: string; rate: number; onStarted?: () => void }) => {
    if (!text.trim()) return;
    stop();
    const ticket = sequence.current;
    setSpeaking(true); // Includes preparation: Stop remains available while audio loads.
    const device = voices.find(v => v.voiceURI === options.voice);
    if (options.voice !== "wally") {
      if (!device || !window.speechSynthesis) {
        setSpeaking(false);
        toast.error("That device voice is unavailable. Choose Wally’s Brian voice in settings.");
        return;
      }
      const utterance = new SpeechSynthesisUtterance(toPhonetic(text));
      utterance.voice = device.voice;
      utterance.rate = options.rate;
      utterance.onstart = () => { if (ticket === sequence.current) options.onStarted?.(); };
      utterance.onend = () => { if (ticket === sequence.current) setSpeaking(false); };
      utterance.onerror = event => {
        if (ticket !== sequence.current) return;
        setSpeaking(false);
        if (event.error !== "canceled" && event.error !== "interrupted") toast.error("The device voice could not play. Your words are still here.");
      };
      window.speechSynthesis.speak(utterance);
      return;
    }
    try {
      const result = await getAudio(text.trim());
      if (ticket !== sequence.current) return;
      const binary = atob(result.audio);
      const bytes = Uint8Array.from(binary, c => c.charCodeAt(0));
      const url = URL.createObjectURL(new Blob([bytes], { type: result.mimeType }));
      objectUrl.current = url;
      const audio = new Audio(url);
      playing.current = audio;
      audio.playbackRate = options.rate;
      audio.onended = () => { if (ticket === sequence.current) { releaseAudio(); setSpeaking(false); } };
      audio.onerror = () => { if (ticket === sequence.current) { releaseAudio(); setSpeaking(false); toast.error("Wally’s audio could not play. Your words are still here."); } };
      await audio.play();
      if (ticket === sequence.current) options.onStarted?.();
    } catch {
      if (ticket !== sequence.current) return;
      releaseAudio();
      setSpeaking(false);
      toast.error("Wally’s voice is unavailable just now. Try again, choose a device voice, or use Show.");
    }
  }, [stop, voices, getAudio, releaseAudio]);
  return { speak, stop, speaking, voices, prefetch };
}
