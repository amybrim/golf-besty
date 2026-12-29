/**
 * Shared Wally speech: Brian online, identified device backup on failure.
 * The backup remains available for Voice Aid and Medical ID.
 */
import { useRef, useState, useCallback, useEffect } from "react";
import { trpc } from "@/lib/trpc";
import { toast } from "sonner";

export function useTTS() {
  const [speaking, setSpeaking] = useState(false);
  const [voiceSource, setVoiceSource] = useState<"wally" | "device" | null>(
    null
  );
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const urlRef = useRef<string | null>(null);
  const sequence = useRef(0);
  const speakMutation = trpc.tts.speak.useMutation();
  const mutationRef = useRef(speakMutation.mutateAsync);
  mutationRef.current = speakMutation.mutateAsync;

  const releaseAudio = useCallback(() => {
    const audio = audioRef.current;
    if (audio) {
      audio.onended = null;
      audio.onerror = null;
      audio.pause();
      audio.removeAttribute("src");
      audio.load();
      audioRef.current = null;
    }
    if (urlRef.current) {
      URL.revokeObjectURL(urlRef.current);
      urlRef.current = null;
    }
  }, []);

  const stop = useCallback(() => {
    sequence.current++;
    releaseAudio();
    window.speechSynthesis?.cancel();
    setSpeaking(false);
    setVoiceSource(null);
  }, [releaseAudio]);
  useEffect(
    () => () => {
      sequence.current++;
      releaseAudio();
      window.speechSynthesis?.cancel();
    },
    [releaseAudio]
  );

  const speak = useCallback(
    async (text: string, onEnd?: () => void) => {
      if (!text.trim()) return;
      stop();
      const ticket = sequence.current;
      setSpeaking(true);
      setVoiceSource("wally");
      const finish = () => {
        if (ticket !== sequence.current) return;
        releaseAudio();
        setSpeaking(false);
        setVoiceSource(null);
        onEnd?.();
      };
      let usedBackup = false;
      const backup = () => {
        if (ticket !== sequence.current || usedBackup) return;
        usedBackup = true;
        releaseAudio();
        if (!window.speechSynthesis) {
          toast.error(
            "Wally’s voice is unavailable. Your words are still here."
          );
          finish();
          return;
        }
        setVoiceSource("device");
        toast(
          "Brian is unavailable. Using your phone’s backup voice, which sounds different.",
          { duration: 8000 }
        );
        const utterance = new SpeechSynthesisUtterance(text);
        utterance.rate = 0.95;
        utterance.pitch = 1;
        utterance.volume = 1;
        const preferred = window.speechSynthesis
          .getVoices()
          .find(
            v =>
              v.name.includes("Daniel") ||
              v.name.includes("Alex") ||
              v.name.includes("Google UK English Male") ||
              v.name.includes("Google US English")
          );
        if (preferred) utterance.voice = preferred;
        utterance.onend = finish;
        utterance.onerror = finish;
        try {
          window.speechSynthesis.speak(utterance);
        } catch {
          finish();
        }
      };
      try {
        const result = await mutationRef.current({ text, profile: "wally" });
        if (ticket !== sequence.current) return;
        const bytes = Uint8Array.from(atob(result.audio), c => c.charCodeAt(0));
        const url = URL.createObjectURL(
          new Blob([bytes], { type: result.mimeType })
        );
        urlRef.current = url;
        const audio = new Audio(url);
        audioRef.current = audio;
        audio.volume = 1;
        audio.playbackRate = 1;
        audio.onended = finish;
        audio.onerror = backup;
        await audio.play();
      } catch {
        backup();
      }
    },
    [stop, releaseAudio]
  );

  return { speak, stop, speaking, voiceSource };
}
