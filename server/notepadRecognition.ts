import { TRPCError } from "@trpc/server";
import { isIP } from "node:net";
import { z } from "zod";

export type InkPoint = { x: number; y: number; t: number };

export const NOTEPAD_LIMITS = {
  maxDimension: 4096,
  maxStrokes: 100,
  maxPointsPerStroke: 1000,
  maxPoints: 10_000,
  // Accept both performance.now() and epoch milliseconds, but not unbounded times.
  maxTimestampMs: 10_000_000_000_000,
  timeoutMs: 8000,
  maxResponseBytes: 64 * 1024,
  maxCandidates: 6, // Best reading and at most five alternatives.
  maxProviderCandidates: 64,
  maxCandidateLength: 2500,
  requestsPerMinute: 65, // 60 requests plus a small five-request burst allowance.
  maxLimiterKeys: 2048,
} as const;

const inkPointSchema = z.object({
  x: z.number().finite().min(0).max(NOTEPAD_LIMITS.maxDimension),
  y: z.number().finite().min(0).max(NOTEPAD_LIMITS.maxDimension),
  t: z.number().finite().min(0).max(NOTEPAD_LIMITS.maxTimestampMs),
}).strict();

export const notepadRecognitionInputSchema = z.object({
  strokes: z.array(z.array(inkPointSchema).max(NOTEPAD_LIMITS.maxPointsPerStroke))
    .max(NOTEPAD_LIMITS.maxStrokes),
  width: z.number().finite().min(1).max(NOTEPAD_LIMITS.maxDimension),
  height: z.number().finite().min(1).max(NOTEPAD_LIMITS.maxDimension),
  cloudConsent: z.literal(true),
}).strict().superRefine((input, ctx) => {
  let points = 0;
  input.strokes.forEach((stroke, strokeIndex) => {
    points += stroke.length;
    stroke.forEach((point, pointIndex) => {
      if (point.x > input.width || point.y > input.height) {
        ctx.addIssue({
          code: "custom",
          path: ["strokes", strokeIndex, pointIndex],
          message: "Writing must stay inside the pad.",
        });
      }
      if (pointIndex > 0 && point.t < stroke[pointIndex - 1].t) {
        ctx.addIssue({
          code: "custom",
          path: ["strokes", strokeIndex, pointIndex, "t"],
          message: "Stroke times must be in order.",
        });
      }
    });
  });
  if (points > NOTEPAD_LIMITS.maxPoints) {
    ctx.addIssue({
      code: "custom",
      path: ["strokes"],
      message: "There is too much writing to read at once.",
    });
  }
});

export type NotepadRecognitionInput = z.infer<typeof notepadRecognitionInputSchema>;
export type NotepadRecognitionResult = {
  candidates: string[];
  engine: "google-input-tools";
};

export function validateNotepadRecognitionInput(input: unknown): NotepadRecognitionInput {
  const parsed = notepadRecognitionInputSchema.safeParse(input);
  if (!parsed.success) {
    // Do not attach submitted ink to an error or log it.
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Online reading needs permission and valid writing inside the pad.",
    });
  }
  return parsed.data;
}

const HANDWRITING_URL =
  "https://www.google.com/inputtools/request?ime=handwriting&app=mobilesearch&cs=1";

/** Adapted from wally-notepad-reference/server/recognition.ts. Experimental only. */
export function buildGoogleHandwritingRequest(input: NotepadRecognitionInput) {
  const ink = input.strokes.filter(stroke => stroke.length > 0).map(stroke => {
    const t0 = stroke[0].t;
    return [
      stroke.map(point => Math.round(point.x)),
      stroke.map(point => Math.round(point.y)),
      stroke.map(point => Math.max(0, Math.round(point.t - t0))),
    ];
  });
  return {
    device: "web",
    options: "enable_pre_space",
    requests: [{
      writing_guide: {
        writing_area_width: Math.round(input.width),
        writing_area_height: Math.round(input.height),
      },
      ink,
      // Deliberately no pre_context or client-selectable language.
      max_num_results: NOTEPAD_LIMITS.maxCandidates,
      language: "en",
    }],
  };
}

function providerError(): TRPCError {
  return new TRPCError({
    code: "BAD_GATEWAY",
    message: "Online reading could not read that writing. Please try again or type your message.",
  });
}

export function parseGoogleHandwritingCandidates(data: unknown): string[] {
  if (!Array.isArray(data) || data[0] !== "SUCCESS" || !Array.isArray(data[1])) {
    throw providerError();
  }
  const first = data[1][0];
  if (!Array.isArray(first) || !Array.isArray(first[1])) throw providerError();
  const candidates: string[] = [];
  const seen = new Set<string>();
  for (const value of first[1].slice(0, NOTEPAD_LIMITS.maxProviderCandidates)) {
    if (typeof value !== "string") continue;
    // Never truncate a phrase into a different message; discard oversized results.
    if (value.length > NOTEPAD_LIMITS.maxCandidateLength) continue;
    const text = value.trim();
    if (!text || seen.has(text)) continue;
    seen.add(text);
    candidates.push(text);
    if (candidates.length === NOTEPAD_LIMITS.maxCandidates) break;
  }
  return candidates;
}

export async function readBoundedProviderResponse(
  response: Response,
  signal: AbortSignal,
): Promise<string> {
  const declaredSize = response.headers.get("content-length");
  if (declaredSize && /^\d+$/.test(declaredSize) &&
      Number(declaredSize) > NOTEPAD_LIMITS.maxResponseBytes) {
    void response.body?.cancel().catch(() => {});
    throw providerError();
  }
  if (!response.body) throw providerError();
  const reader = response.body.getReader();
  const cancel = () => { void reader.cancel().catch(() => {}); };
  signal.addEventListener("abort", cancel, { once: true });
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0;
  let text = "";
  try {
    signal.throwIfAborted();
    while (true) {
      const chunk = await reader.read();
      signal.throwIfAborted();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > NOTEPAD_LIMITS.maxResponseBytes) {
        cancel();
        throw providerError();
      }
      text += decoder.decode(chunk.value, { stream: true });
    }
    return text + decoder.decode();
  } finally {
    signal.removeEventListener("abort", cancel);
    reader.releaseLock();
  }
}

/** No storage, analytics, raw-ink logging, retries, or supported-API/SLA assumption. */
export async function recognizeHandwriting(input: unknown): Promise<NotepadRecognitionResult> {
  const validated = validateNotepadRecognitionInput(input);
  const body = buildGoogleHandwritingRequest(validated);
  if (body.requests[0].ink.length === 0) {
    return { candidates: [], engine: "google-input-tools" };
  }
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new TRPCError({
        code: "TIMEOUT",
        message: "Online reading took too long. Please try again or type your message.",
      }));
      controller.abort();
    }, NOTEPAD_LIMITS.timeoutMs);
  });
  const request = async (): Promise<NotepadRecognitionResult> => {
    const response = await fetch(HANDWRITING_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: controller.signal,
      redirect: "error",
      credentials: "omit",
    });
    if (!response.ok) {
      void response.body?.cancel().catch(() => {});
      if (response.status === 429 || response.status === 503) {
        throw new TRPCError({
          code: "SERVICE_UNAVAILABLE",
          message: "Online reading is busy. Please try again shortly.",
        });
      }
      throw providerError();
    }
    const text = await readBoundedProviderResponse(response, controller.signal);
    let data: unknown;
    try { data = JSON.parse(text); } catch { throw providerError(); }
    return { candidates: parseGoogleHandwritingCandidates(data), engine: "google-input-tools" };
  };
  try {
    // The deadline also covers a stalled response body or a fetch ignoring abort.
    return await Promise.race([request(), deadline]);
  } catch (error) {
    if (error instanceof TRPCError) throw error;
    throw providerError();
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    controller.abort();
  }
}

export type NotepadRequest = {
  headers: Record<string, string | string[] | undefined>;
  socket?: { remoteAddress?: string; encrypted?: boolean };
  protocol?: string;
  app?: { get(name: string): unknown };
};

function normalizeAddress(address: string | undefined): string | undefined {
  if (!address || address.length > 64 || address.includes("%")) return undefined;
  const value = address.trim();
  if (isIP(value) === 4) return value;
  if (isIP(value) !== 6) return undefined;
  const canonical = new URL(`http://[${value}]`).hostname.slice(1, -1);
  const mapped = /^::ffff:([0-9a-f]+):([0-9a-f]+)$/.exec(canonical);
  if (mapped) {
    const high = parseInt(mapped[1], 16);
    const low = parseInt(mapped[2], 16);
    return `${high >>> 8}.${high & 255}.${low >>> 8}.${low & 255}`;
  }
  return canonical;
}

function trustedProxy(req: NotepadRequest, address: string, hop: number): boolean {
  // The managed preview reverse proxy connects locally. Do not trust arbitrary
  // public/private peers or client-supplied forwarding headers by default.
  if (address === "::1" || address.startsWith("127.")) return true;
  const trust = req.app?.get("trust proxy fn");
  if (typeof trust !== "function") return false;
  try { return trust(address, hop) === true; } catch { return false; }
}

function forwardedValues(value: string | string[] | undefined): string[] | undefined {
  if (typeof value !== "string" || value.length > 2048) return undefined;
  const values = value.split(",").map(item => item.trim());
  if (values.length > 16 || values.some(item => !item)) return undefined;
  return values;
}

export function getNotepadRequestAddress(req: NotepadRequest): string {
  const peer = normalizeAddress(req.socket?.remoteAddress);
  if (!peer) return "unknown";
  if (!trustedProxy(req, peer, 0)) return peer;
  const forwarded = forwardedValues(req.headers["x-forwarded-for"]);
  if (!forwarded) return peer;
  let address = peer;
  let hop = 0;
  // Walk from the immediate peer toward the client and stop at the first
  // untrusted address, rather than accepting a spoofable leftmost XFF value.
  for (let index = forwarded.length - 1; index >= 0; index--) {
    if (!trustedProxy(req, address, hop)) break;
    const next = normalizeAddress(forwarded[index]);
    if (!next) return peer;
    address = next;
    hop++;
  }
  return address;
}

function originForHost(host: string | undefined, protocol: string): string | undefined {
  if (!host || host.length > 300 || /[\/\\?#@,\s]/.test(host)) return undefined;
  if (protocol !== "http" && protocol !== "https") return undefined;
  try { return new URL(`${protocol}://${host}`).origin; } catch { return undefined; }
}

export function enforceNotepadRequestOrigin(req: NotepadRequest): void {
  const header = req.headers.origin;
  if (header === undefined) return;
  const reject = () => {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "Online reading must be requested from this Wally page.",
    });
  };
  if (typeof header !== "string" || header.length > 512) return reject();
  let origin: URL;
  try { origin = new URL(header); } catch { return reject(); }
  if ((origin.protocol !== "http:" && origin.protocol !== "https:") ||
      origin.username || origin.password || origin.pathname !== "/" ||
      origin.search || origin.hash || /[\s,\\]/.test(header)) return reject();

  const protocol = req.socket?.encrypted ? "https" : (req.protocol ?? "http");
  const host = typeof req.headers.host === "string" ? req.headers.host : undefined;
  const allowed = new Set<string>();
  const direct = originForHost(host, protocol);
  if (direct) allowed.add(direct);
  // Managed preview terminates HTTPS outside Express and preserves Host, but
  // its nonlocal proxy is not in this app's trust-proxy configuration. The
  // exact direct managed hostname is safe to match without trusting XFF/XFH.
  if (host && /^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.manus\.(?:computer|space)$/i.test(host)) {
    const managedHttps = originForHost(host, "https");
    if (managedHttps) allowed.add(managedHttps);
  }
  const peer = normalizeAddress(req.socket?.remoteAddress);
  if (peer && trustedProxy(req, peer, 0)) {
    // Only the last (nearest trusted proxy) value is authoritative. Keep the
    // direct host too, so local requests and managed preview both work.
    const hosts = forwardedValues(req.headers["x-forwarded-host"]);
    const protocols = forwardedValues(req.headers["x-forwarded-proto"]);
    const forwardedHost = hosts?.[hosts.length - 1] ?? host;
    const forwardedProtocol = protocols?.[protocols.length - 1] ?? protocol;
    const forwardedOrigin = originForHost(forwardedHost, forwardedProtocol);
    if (forwardedOrigin) allowed.add(forwardedOrigin);
  }
  if (!allowed.has(origin.origin)) reject();
}

export type NotepadRateLimiter = {
  allow(address: string): boolean;
  readonly size: number;
};

export function createNotepadRateLimiter(options: {
  now?: () => number;
  maxKeys?: number;
} = {}): NotepadRateLimiter {
  const now = options.now ?? (() => Date.now());
  const maxKeys = options.maxKeys ?? NOTEPAD_LIMITS.maxLimiterKeys;
  if (!Number.isInteger(maxKeys) || maxKeys < 1 || maxKeys > NOTEPAD_LIMITS.maxLimiterKeys) {
    throw new Error("Invalid Notepad limiter capacity.");
  }
  const requests = new Map<string, number[]>();
  const windowMs = 60_000;
  let lastTime = 0;
  let nextSweep = 0;
  return {
    get size() { return requests.size; },
    allow(address) {
      // Canonical IP keys or one shared fallback; never arbitrary header strings.
      const key = normalizeAddress(address) ?? "unknown";
      const time = Math.max(lastTime, now());
      lastTime = time;
      const cutoff = time - windowMs;
      if (time >= nextSweep) {
        requests.forEach((timestamps, storedKey) => {
          if (timestamps[timestamps.length - 1] <= cutoff) requests.delete(storedKey);
        });
        nextSweep = time + windowMs;
      }
      const timestamps = requests.get(key) ?? [];
      while (timestamps.length && timestamps[0] <= cutoff) timestamps.shift();
      // Fail closed rather than evict active limits and enable address rotation.
      if (!requests.has(key) && requests.size >= maxKeys) return false;
      if (timestamps.length >= NOTEPAD_LIMITS.requestsPerMinute) return false;
      timestamps.push(time);
      requests.set(key, timestamps);
      return true;
    },
  };
}
