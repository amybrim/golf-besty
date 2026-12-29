import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TrpcContext } from "./_core/context";
import { appRouter } from "./routers";
import { createNotepadRouter } from "./notepadRouter";
import {
  buildGoogleHandwritingRequest,
  createNotepadRateLimiter,
  enforceNotepadRequestOrigin,
  getNotepadRequestAddress,
  NOTEPAD_LIMITS,
  parseGoogleHandwritingCandidates,
  recognizeHandwriting,
  type NotepadRecognitionInput,
  type NotepadRequest,
} from "./notepadRecognition";

const validInput = (): NotepadRecognitionInput => ({
  strokes: [[{ x: 10, y: 20, t: 100 }, { x: 30, y: 40, t: 150 }]],
  width: 400,
  height: 300,
  cloudConsent: true,
});

function context(request: Partial<NotepadRequest> = {}): TrpcContext {
  return {
    req: {
      headers: { host: "wally.example", origin: "https://wally.example" },
      protocol: "https",
      socket: { remoteAddress: "192.0.2.1" },
      ...request,
    } as TrpcContext["req"],
    res: {} as TrpcContext["res"],
    user: null,
  };
}

function success(candidates: unknown[] = ["Synthetic test"]): Response {
  return new Response(JSON.stringify(["SUCCESS", [["synthetic", candidates]]]), {
    headers: { "Content-Type": "application/json" },
  });
}

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  fetchMock = vi.fn(async () => success());
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("notepad.recognize real router input contract", () => {
  it("is registered on appRouter and works as a guest without database/auth calls", async () => {
    const result = await appRouter.createCaller(context()).notepad.recognize(validInput());
    expect(result).toEqual({ candidates: ["Synthetic test"], engine: "google-input-tools" });
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  const badInputs: [string, () => unknown][] = [
    ["missing consent", () => ({ ...validInput(), cloudConsent: undefined })],
    ["revoked consent", () => ({ ...validInput(), cloudConsent: false })],
    ["string consent", () => ({ ...validInput(), cloudConsent: "true" })],
    ["numeric consent", () => ({ ...validInput(), cloudConsent: 1 })],
    ["zero width", () => ({ ...validInput(), width: 0 })],
    ["negative height", () => ({ ...validInput(), height: -1 })],
    ["oversized width", () => ({ ...validInput(), width: 4097 })],
    ["oversized height", () => ({ ...validInput(), height: 4097 })],
    ["nonfinite width", () => ({ ...validInput(), width: Infinity })],
    ["nonfinite height", () => ({ ...validInput(), height: NaN })],
    ["negative x", () => ({ ...validInput(), strokes: [[{ x: -1, y: 1, t: 0 }]] })],
    ["negative y", () => ({ ...validInput(), strokes: [[{ x: 1, y: -1, t: 0 }]] })],
    ["x beyond width", () => ({ ...validInput(), strokes: [[{ x: 401, y: 1, t: 0 }]] })],
    ["y beyond height", () => ({ ...validInput(), strokes: [[{ x: 1, y: 301, t: 0 }]] })],
    ["nonfinite x", () => ({ ...validInput(), strokes: [[{ x: Infinity, y: 1, t: 0 }]] })],
    ["nonfinite y", () => ({ ...validInput(), strokes: [[{ x: 1, y: NaN, t: 0 }]] })],
    ["nonfinite t", () => ({ ...validInput(), strokes: [[{ x: 1, y: 1, t: Infinity }]] })],
    ["negative t", () => ({ ...validInput(), strokes: [[{ x: 1, y: 1, t: -1 }]] })],
    ["unbounded t", () => ({ ...validInput(), strokes: [[{ x: 1, y: 1, t: NOTEPAD_LIMITS.maxTimestampMs + 1 }]] })],
    ["decreasing times", () => ({ ...validInput(), strokes: [[{ x: 1, y: 1, t: 2 }, { x: 2, y: 2, t: 1 }]] })],
    ["too many strokes", () => ({ ...validInput(), strokes: Array.from({ length: 101 }, () => []) })],
    ["too many stroke points", () => ({ ...validInput(), strokes: [Array.from({ length: 1001 }, () => ({ x: 1, y: 1, t: 0 }))] })],
    ["too many aggregate points", () => ({ ...validInput(), strokes: Array.from({ length: 11 }, () => Array.from({ length: 1000 }, () => ({ x: 1, y: 1, t: 0 }))) })],
    ["client language", () => ({ ...validInput(), language: "fr" })],
    ["client pre-context", () => ({ ...validInput(), pre_context: "not allowed" })],
    ["extra point fields", () => ({ ...validInput(), strokes: [[{ x: 1, y: 1, t: 0, label: "not allowed" }]] })],
  ];

  it.each(badInputs)("rejects %s before any provider fetch", async (_, input) => {
    const caller = createNotepadRouter().createCaller(context());
    await expect(caller.recognize(input() as NotepadRecognitionInput)).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("also validates the exported provider entry before fetch", async () => {
    await expect(recognizeHandwriting({ ...validInput(), cloudConsent: false })).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("accepts exact bounds, tied times, per-stroke resets and epoch timestamps", async () => {
    const input = {
      ...validInput(), width: 4096, height: 4096,
      strokes: [
        [{ x: 0, y: 4096, t: 1_800_000_000_000 }, { x: 4096, y: 0, t: 1_800_000_000_000 }],
        [{ x: 1, y: 1, t: 0 }],
      ],
    };
    await expect(createNotepadRouter().createCaller(context()).recognize(input)).resolves.toMatchObject({ engine: "google-input-tools" });
  });

  it("accepts the exact aggregate, stroke and dimension limits", async () => {
    const stroke = Array.from({ length: 1000 }, (_, t) => ({ x: 1, y: 1, t }));
    const input = {
      ...validInput(), width: 1, height: 1,
      strokes: [...Array.from({ length: 10 }, () => stroke), ...Array.from({ length: 90 }, () => [])],
    };
    await expect(createNotepadRouter().createCaller(context()).recognize(input)).resolves.toMatchObject({ engine: "google-input-tools" });
  });

  it.each([[], [[]], [[], []]].map(strokes => ({ strokes })))("returns an empty pad without fetching", async ({ strokes }) => {
    const result = await createNotepadRouter().createCaller(context()).recognize({ ...validInput(), strokes });
    expect(result).toEqual({ candidates: [], engine: "google-input-tools" });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("Google Input Tools protocol and bounded parsing", () => {
  it("reuses reference ink conversion with fixed English and no text context", async () => {
    const input = {
      ...validInput(), width: 400.4, height: 300.4,
      strokes: [[], [{ x: 10.4, y: 20.6, t: 100.2 }, { x: 30.6, y: 40.4, t: 150.8 }]],
    };
    await createNotepadRouter().createCaller(context()).recognize(input);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://www.google.com/inputtools/request?ime=handwriting&app=mobilesearch&cs=1");
    expect(init).toMatchObject({ method: "POST", redirect: "error", credentials: "omit" });
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(JSON.parse(init.body as string)).toEqual({
      device: "web", options: "enable_pre_space",
      requests: [{
        writing_guide: { writing_area_width: 400, writing_area_height: 300 },
        ink: [[[10, 31], [21, 40], [0, 51]]],
        max_num_results: 6, language: "en",
      }],
    });
    expect(buildGoogleHandwritingRequest(input).requests[0]).not.toHaveProperty("pre_context");
  });

  it("trims, deduplicates, filters malformed entries, and caps best-plus-five candidates", async () => {
    fetchMock.mockResolvedValueOnce(success([" A ", "A", 42, null, "", "  ", "B", "C", "D", "E", "F", "G"]));
    const result = await createNotepadRouter().createCaller(context()).recognize(validInput());
    expect(result.candidates).toEqual(["A", "B", "C", "D", "E", "F"]);
  });

  it("discards overlong text without silently changing its meaning", () => {
    expect(parseGoogleHandwritingCandidates(["SUCCESS", [["", ["x".repeat(2501), "x".repeat(2500), "short"]]]]))
      .toEqual(["x".repeat(2500), "short"]);
  });

  it("bounds provider candidate inspection", () => {
    const values = [...Array.from({ length: 64 }, () => null), "outside scan cap"];
    expect(parseGoogleHandwritingCandidates(["SUCCESS", [["", values]]])).toEqual([]);
  });

  it("allows a valid response with no guesses", async () => {
    fetchMock.mockResolvedValueOnce(success([]));
    await expect(createNotepadRouter().createCaller(context()).recognize(validInput())).resolves.toEqual({ candidates: [], engine: "google-input-tools" });
  });

  it.each([null, {}, ["ERROR", []], ["SUCCESS", "bad"], ["SUCCESS", []], ["SUCCESS", [[]]], ["SUCCESS", [["", "bad"]]]].map(data => ({ data })))(
    "rejects malformed provider shape $data with a friendly code", async ({ data }) => {
      fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(data)));
      await expect(createNotepadRouter().createCaller(context()).recognize(validInput())).rejects.toMatchObject({ code: "BAD_GATEWAY" });
      expect(fetchMock).toHaveBeenCalledOnce();
    },
  );

  it("rejects invalid JSON without reflecting provider text", async () => {
    fetchMock.mockResolvedValueOnce(new Response("synthetic private-looking provider body"));
    const error = await createNotepadRouter().createCaller(context()).recognize(validInput()).catch(value => value);
    expect(error).toMatchObject({ code: "BAD_GATEWAY" });
    expect(error.message).not.toContain("private-looking");
  });

  it("rejects an oversized declared response before reading", async () => {
    const cancel = vi.fn();
    fetchMock.mockResolvedValueOnce(new Response(new ReadableStream({ cancel }), {
      headers: { "Content-Length": String(NOTEPAD_LIMITS.maxResponseBytes + 1) },
    }));
    await expect(createNotepadRouter().createCaller(context()).recognize(validInput())).rejects.toMatchObject({ code: "BAD_GATEWAY" });
    expect(cancel).toHaveBeenCalledOnce();
  });

  it("counts actual streamed bytes even when content-length is absent or dishonest", async () => {
    const cancel = vi.fn();
    fetchMock.mockResolvedValueOnce(new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array(40_000));
        controller.enqueue(new Uint8Array(30_000));
      },
      cancel,
    }), { headers: { "Content-Length": "1" } }));
    await expect(createNotepadRouter().createCaller(context()).recognize(validInput())).rejects.toMatchObject({ code: "BAD_GATEWAY" });
    expect(cancel).toHaveBeenCalledOnce();
  });

  it.each([400, 500])("maps HTTP %i to BAD_GATEWAY with no retries", async status => {
    fetchMock.mockResolvedValueOnce(new Response("not exposed", { status }));
    await expect(createNotepadRouter().createCaller(context()).recognize(validInput())).rejects.toMatchObject({ code: "BAD_GATEWAY" });
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it.each([429, 503])("maps busy HTTP %i to SERVICE_UNAVAILABLE with no retries", async status => {
    fetchMock.mockResolvedValueOnce(new Response("not exposed", { status }));
    await expect(createNotepadRouter().createCaller(context()).recognize(validInput())).rejects.toMatchObject({ code: "SERVICE_UNAVAILABLE" });
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("maps a network error without leaking its message or cause", async () => {
    fetchMock.mockRejectedValueOnce(new Error("sensitive synthetic diagnostic"));
    const error = await createNotepadRouter().createCaller(context()).recognize(validInput()).catch(value => value);
    expect(error).toMatchObject({ code: "BAD_GATEWAY" });
    expect(error.message).not.toContain("sensitive");
    expect(error.cause).toBeUndefined();
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("times out at eight seconds even if fetch ignores abort", async () => {
    vi.useFakeTimers();
    fetchMock.mockImplementationOnce(() => new Promise(() => {}));
    const pending = createNotepadRouter().createCaller(context()).recognize(validInput());
    const rejected = expect(pending).rejects.toMatchObject({ code: "TIMEOUT" });
    await vi.advanceTimersByTimeAsync(7999);
    expect(fetchMock).toHaveBeenCalledOnce();
    expect((fetchMock.mock.calls[0][1] as RequestInit).signal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await rejected;
    expect((fetchMock.mock.calls[0][1] as RequestInit).signal?.aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("times out a stalled body and cancels it", async () => {
    vi.useFakeTimers();
    const cancel = vi.fn();
    fetchMock.mockResolvedValueOnce(new Response(new ReadableStream({ cancel })));
    const pending = createNotepadRouter().createCaller(context()).recognize(validInput());
    const rejected = expect(pending).rejects.toMatchObject({ code: "TIMEOUT" });
    await vi.advanceTimersByTimeAsync(8000);
    await rejected;
    expect(cancel).toHaveBeenCalledOnce();
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("does not log raw writing or candidate text", async () => {
    const spies = ["log", "warn", "error", "info", "debug"].map(method => vi.spyOn(console, method as "log").mockImplementation(() => {}));
    await createNotepadRouter().createCaller(context()).recognize(validInput());
    expect(spies.every(spy => spy.mock.calls.length === 0)).toBe(true);
  });
});

describe("request origin and safe address", () => {
  it.each(["https://other.example", "http://wally.example", "https://wally.example:8443", "null", "invalid", "https://user@wally.example", "https://wally.example/path", "https://wally.example?x=1"])(
    "rejects origin %s before fetch", async origin => {
      const caller = createNotepadRouter().createCaller(context({ headers: { host: "wally.example", origin } }));
      await expect(caller.recognize(validInput())).rejects.toMatchObject({ code: "FORBIDDEN" });
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it("allows requests without Origin", async () => {
    await expect(createNotepadRouter().createCaller(context({ headers: { host: "wally.example" } })).recognize(validInput()))
      .resolves.toMatchObject({ engine: "google-input-tools" });
  });

  it("allows the trusted forwarded preview host and also the direct request host", async () => {
    const preview = "3000-synthetic.us5.manus.computer";
    const headers = {
      host: "localhost:3000",
      origin: `https://${preview}`,
      "x-forwarded-host": preview,
      "x-forwarded-proto": "https",
    };
    const request = { headers, protocol: "http", socket: { remoteAddress: "::ffff:127.0.0.1" } };
    await expect(createNotepadRouter().createCaller(context(request)).recognize(validInput())).resolves.toMatchObject({ engine: "google-input-tools" });
    await expect(createNotepadRouter().createCaller(context({ ...request, headers: { ...headers, origin: "http://localhost:3000" } })).recognize(validInput()))
      .resolves.toMatchObject({ engine: "google-input-tools" });
  });

  it("supports a nonlocal proxy only when Express explicitly trusts the peer", () => {
    const request = {
      headers: { host: "internal:3000", origin: "https://preview.example", "x-forwarded-host": "preview.example", "x-forwarded-proto": "https" },
      socket: { remoteAddress: "10.0.0.2" }, protocol: "http",
      app: { get: () => (address: string) => address === "10.0.0.2" },
    };
    expect(() => enforceNotepadRequestOrigin(request)).not.toThrow();
  });

  it("supports HTTPS on the direct managed-preview Host without trusting a private peer", async () => {
    const preview = "3000-synthetic.us5.manus.computer";
    const request = {
      headers: {
        host: preview, origin: `https://${preview}`,
        "x-forwarded-for": "198.51.100.1, 172.19.11.81", "x-forwarded-proto": "https",
      },
      socket: { remoteAddress: "::ffff:10.36.166.1" }, protocol: "http",
    };
    await expect(createNotepadRouter().createCaller(context(request)).recognize(validInput()))
      .resolves.toMatchObject({ engine: "google-input-tools" });
    expect(getNotepadRequestAddress(request)).toBe("10.36.166.1");
    expect(() => enforceNotepadRequestOrigin({ ...request, headers: { ...request.headers, origin: "https://different.us5.manus.computer" } }))
      .toThrowError(expect.objectContaining({ code: "FORBIDDEN" }));
  });

  it("does not allow managed-domain suffix confusion or a spoofed forwarded managed host", () => {
    const request = {
      headers: { host: "preview.manus.computer.attacker.example", origin: "https://preview.manus.computer.attacker.example" },
      socket: { remoteAddress: "10.36.166.1" }, protocol: "http",
    };
    expect(() => enforceNotepadRequestOrigin(request)).toThrowError(expect.objectContaining({ code: "FORBIDDEN" }));
    expect(() => enforceNotepadRequestOrigin({ ...request, headers: {
      host: "localhost:3000", origin: "https://preview.manus.computer",
      "x-forwarded-host": "preview.manus.computer", "x-forwarded-proto": "https",
    } })).toThrowError(expect.objectContaining({ code: "FORBIDDEN" }));
  });

  it("ignores spoofed forwarded host and proto from an untrusted peer", async () => {
    const caller = createNotepadRouter().createCaller(context({ headers: {
      host: "wally.example", origin: "https://attacker.example",
      "x-forwarded-host": "attacker.example", "x-forwarded-proto": "https",
    } }));
    await expect(caller.recognize(validInput())).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("uses only the nearest trusted forwarded host, not a spoofed leftmost value", () => {
    const request = {
      headers: { host: "localhost:3000", origin: "https://attacker.example", "x-forwarded-host": "attacker.example, preview.example", "x-forwarded-proto": "https, https" },
      socket: { remoteAddress: "127.0.0.1" }, protocol: "http",
    };
    expect(() => enforceNotepadRequestOrigin(request)).toThrowError(expect.objectContaining({ code: "FORBIDDEN" }));
    expect(() => enforceNotepadRequestOrigin({ ...request, headers: { ...request.headers, origin: "https://preview.example" } })).not.toThrow();
  });

  it("rejects header arrays rather than silently trusting one value", () => {
    expect(() => enforceNotepadRequestOrigin({ headers: { host: "wally.example", origin: ["https://wally.example"] }, protocol: "https" }))
      .toThrowError(expect.objectContaining({ code: "FORBIDDEN" }));
  });

  it("uses the socket address rather than attacker XFF for untrusted peers", () => {
    expect(getNotepadRequestAddress({ headers: { "x-forwarded-for": "198.51.100.2" }, socket: { remoteAddress: "::ffff:192.0.2.1" } }))
      .toBe("192.0.2.1");
  });

  it("walks XFF right to left and stops at the first untrusted hop", () => {
    expect(getNotepadRequestAddress({ headers: { "x-forwarded-for": "198.51.100.9, 192.0.2.2" }, socket: { remoteAddress: "127.0.0.1" } }))
      .toBe("192.0.2.2");
    expect(getNotepadRequestAddress({ headers: { "x-forwarded-for": "192.0.2.2, 127.0.0.2" }, socket: { remoteAddress: "127.0.0.1" } }))
      .toBe("192.0.2.2");
  });

  it.each([
    { label: "non-IP", forwarded: "garbage" },
    { label: "oversized", forwarded: "x".repeat(3000) },
    { label: "port-bearing", forwarded: "192.0.2.1:1234" },
    { label: "array", forwarded: ["192.0.2.1"] },
    { label: "empty-hop", forwarded: "192.0.2.1,,127.0.0.2" },
  ])(
    "falls back safely for $label XFF", ({ forwarded }) => {
      expect(getNotepadRequestAddress({ headers: { "x-forwarded-for": forwarded }, socket: { remoteAddress: "127.0.0.1" } })).toBe("127.0.0.1");
    },
  );

  it("uses one bounded fallback key when no safe peer exists", () => {
    expect(getNotepadRequestAddress({ headers: { "x-forwarded-for": "192.0.2.1" } })).toBe("unknown");
  });
});

describe("bounded rolling Notepad rate limiter", () => {
  it("allows approximately 60/minute plus five burst requests, blocks before fetch, and recovers", async () => {
    let now = 0;
    const limiter = createNotepadRateLimiter({ now: () => now });
    const caller = createNotepadRouter(limiter).createCaller(context());
    for (let index = 0; index < 65; index++) await caller.recognize(validInput());
    await expect(caller.recognize(validInput())).rejects.toMatchObject({ code: "TOO_MANY_REQUESTS" });
    expect(fetchMock).toHaveBeenCalledTimes(65);
    now = 59_999;
    await expect(caller.recognize(validInput())).rejects.toMatchObject({ code: "TOO_MANY_REQUESTS" });
    now = 60_000;
    await expect(caller.recognize(validInput())).resolves.toMatchObject({ engine: "google-input-tools" });
    expect(fetchMock).toHaveBeenCalledTimes(66);
  });

  it("cannot bypass the limit by rotating a spoofed XFF", async () => {
    const notepad = createNotepadRouter();
    for (let index = 0; index < 65; index++) {
      await notepad.createCaller(context({ headers: { host: "wally.example", "x-forwarded-for": `198.51.100.${index}` } })).recognize(validInput());
    }
    await expect(notepad.createCaller(context({ headers: { host: "wally.example", "x-forwarded-for": "203.0.113.1" } })).recognize(validInput()))
      .rejects.toMatchObject({ code: "TOO_MANY_REQUESTS" });
    expect(fetchMock).toHaveBeenCalledTimes(65);
  });

  it("does not consume quota for invalid input or cross-origin requests", async () => {
    const limiter = createNotepadRateLimiter();
    const notepad = createNotepadRouter(limiter);
    await expect(notepad.createCaller(context()).recognize({ ...validInput(), cloudConsent: false } as unknown as NotepadRecognitionInput))
      .rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(notepad.createCaller(context({ headers: { host: "wally.example", origin: "https://other.example" } })).recognize(validInput()))
      .rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(limiter.size).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("caps memory, fails closed at capacity, and prunes expired addresses", () => {
    let now = 0;
    const limiter = createNotepadRateLimiter({ now: () => now, maxKeys: 2 });
    expect(limiter.allow("192.0.2.1")).toBe(true);
    expect(limiter.allow("192.0.2.2")).toBe(true);
    expect(limiter.allow("192.0.2.3")).toBe(false);
    expect(limiter.size).toBe(2);
    expect(limiter.allow("192.0.2.1")).toBe(true);
    now = 60_000;
    expect(limiter.allow("192.0.2.3")).toBe(true);
    expect(limiter.size).toBe(1);
  });

  it("canonicalizes mapped IPv4 and IPv6 so equivalent addresses share quota", () => {
    const limiter = createNotepadRateLimiter();
    for (let index = 0; index < 65; index++) expect(limiter.allow("192.0.2.1")).toBe(true);
    expect(limiter.allow("::ffff:192.0.2.1")).toBe(false);
    for (let index = 0; index < 65; index++) expect(limiter.allow("2001:db8::1")).toBe(true);
    expect(limiter.allow("2001:0db8:0:0:0:0:0:1")).toBe(false);
    expect(limiter.size).toBe(2);
  });

  it("keeps arbitrary invalid address values in one bounded fallback bucket", () => {
    const limiter = createNotepadRateLimiter();
    for (let index = 0; index < 65; index++) expect(limiter.allow(`synthetic-invalid-${index}`)).toBe(true);
    expect(limiter.allow("another-invalid-value")).toBe(false);
    expect(limiter.size).toBe(1);
  });

  it("counts failed provider calls and does not automatically retry", async () => {
    fetchMock.mockImplementation(async () => { throw new Error("synthetic network failure"); });
    const caller = createNotepadRouter().createCaller(context());
    for (let index = 0; index < 65; index++) {
      await expect(caller.recognize(validInput())).rejects.toMatchObject({ code: "BAD_GATEWAY" });
    }
    await expect(caller.recognize(validInput())).rejects.toMatchObject({ code: "TOO_MANY_REQUESTS" });
    expect(fetchMock).toHaveBeenCalledTimes(65);
  });
});
