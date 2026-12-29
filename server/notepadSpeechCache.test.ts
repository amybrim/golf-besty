import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("./tts", () => ({ textToSpeech: vi.fn() }));
import { textToSpeech } from "./tts";
import { notepadSpeech } from "./notepadSpeechCache";
const provider = vi.mocked(textToSpeech);
beforeEach(() => provider.mockReset());
describe("Notepad speech caching", () => {
  it("reuses same-text audio within the same scope and preserves Wally profile", async () => {
    provider.mockResolvedValue(Buffer.from("audio"));
    await notepadSpeech("synthetic cache line", "test-scope-one");
    await notepadSpeech("synthetic cache line", "test-scope-one");
    expect(provider).toHaveBeenCalledTimes(1);
    expect(provider).toHaveBeenCalledWith("synthetic cache line", "wally", expect.any(AbortSignal));
  });
  it("does not share private scope caches", async () => {
    provider.mockResolvedValue(Buffer.from("audio"));
    await notepadSpeech("scope isolation line", "scope-a");
    await notepadSpeech("scope isolation line", "scope-b");
    expect(provider).toHaveBeenCalledTimes(2);
  });
  it("deduplicates in-flight same-scope requests", async () => {
    provider.mockResolvedValue(Buffer.from("audio"));
    await Promise.all([notepadSpeech("inflight line", "scope-c"), notepadSpeech("inflight line", "scope-c")]);
    expect(provider).toHaveBeenCalledTimes(1);
  });
  it("does not cache errors", async () => {
    provider.mockResolvedValueOnce(null).mockResolvedValueOnce(Buffer.from("audio"));
    expect(await notepadSpeech("retryable synthetic line", "scope-d")).toBeNull();
    expect(await notepadSpeech("retryable synthetic line", "scope-d")).toEqual(Buffer.from("audio"));
    expect(provider).toHaveBeenCalledTimes(2);
  });
  it("aborts a stalled provider and permits a fresh same-text retry", async () => {
    vi.useFakeTimers();
    try {
      provider.mockImplementationOnce(() => new Promise(() => {})).mockResolvedValueOnce(Buffer.from("retry"));
      const stalled = notepadSpeech("deadline line", "scope-timeout");
      await vi.advanceTimersByTimeAsync(12001);
      expect(await stalled).toBeNull();
      expect(provider.mock.calls[0][2]?.aborted).toBe(true);
      expect(await notepadSpeech("deadline line", "scope-timeout")).toEqual(Buffer.from("retry"));
      expect(provider).toHaveBeenCalledTimes(2);
    } finally { vi.useRealTimers(); }
  });
});
