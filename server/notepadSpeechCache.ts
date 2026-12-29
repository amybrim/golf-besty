import { createHash } from "node:crypto";
import { textToSpeech } from "./tts";
const cache = new Map<string, { value: Buffer; expires: number }>();
const inflight = new Map<string, Promise<Buffer | null>>();
const MAX_CACHE = 32;
const MAX_BYTES = 8 * 1024 * 1024;
export async function notepadSpeech(text: string, scope: string): Promise<Buffer | null> {
  const key = createHash("sha256").update(`${scope}\0${text}`).digest("hex");
  const hit = cache.get(key);
  if (hit && hit.expires > Date.now()) return hit.value;
  if (hit) cache.delete(key);
  const existing = inflight.get(key);
  if (existing) return existing;
  if (inflight.size >= MAX_CACHE) return null;
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<null>(resolve => {
    timer = setTimeout(() => { controller.abort(); resolve(null); }, 12000);
  });
  const task = Promise.race([textToSpeech(text, "wally", controller.signal), deadline]).then(value => {
    if (value && !controller.signal.aborted && value.length <= MAX_BYTES) {
      cache.set(key, { value, expires: Date.now() + 120000 });
      let bytes = Array.from(cache.values()).reduce((n, item) => n + item.value.length, 0);
      while (cache.size > MAX_CACHE || bytes > MAX_BYTES) {
        const oldest = cache.keys().next().value;
        if (!oldest) break;
        bytes -= cache.get(oldest)!.value.length;
        cache.delete(oldest);
      }
    }
    return value;
  });
  inflight.set(key, task);
  try { return await task; } finally {
    if (timer) clearTimeout(timer);
    controller.abort();
    if (inflight.get(key) === task) inflight.delete(key);
  }
}
