import assert from "node:assert/strict";
import fs from "node:fs/promises";
const { chromium } = await import(
  process.env.PLAYWRIGHT_MODULE || "playwright"
);
const base = process.env.WALLY_TEST_URL || "http://127.0.0.1:3000";
const output = process.env.WALLY_TEST_OUTPUT || "/tmp/wally-voice-uniformity";
await fs.mkdir(output, { recursive: true });
const browser = await chromium.launch({
  headless: true,
  args: ["--no-sandbox", "--autoplay-policy=no-user-gesture-required"],
});
const results = [];
const calls = [];
const errors = [];
let failVoice = false,
  delayVoice = 0;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const bytes = Buffer.alloc(44 + 16000 * 2 * 2);
bytes.write("RIFF", 0);
bytes.writeUInt32LE(bytes.length - 8, 4);
bytes.write("WAVEfmt ", 8);
bytes.writeUInt32LE(16, 16);
bytes.writeUInt16LE(1, 20);
bytes.writeUInt16LE(1, 22);
bytes.writeUInt32LE(16000, 24);
bytes.writeUInt32LE(32000, 28);
bytes.writeUInt16LE(2, 32);
bytes.writeUInt16LE(16, 34);
bytes.write("data", 36);
bytes.writeUInt32LE(bytes.length - 44, 40);
const audio = bytes.toString("base64");
try {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
  });
  await context.addInitScript(() => {
    window.__deviceSpeech = [];
    window.__audioPlayback = [];
    const NativeAudio = window.Audio;
    window.Audio = class extends NativeAudio {
      play() {
        window.__audioPlayback.push({
          rate: this.playbackRate,
          volume: this.volume,
        });
        return super.play();
      }
    };
    Object.defineProperty(window, "SpeechSynthesisUtterance", {
      configurable: true,
      value: class {
        constructor(text) {
          this.text = text;
        }
      },
    });
    Object.defineProperty(window, "speechSynthesis", {
      configurable: true,
      value: {
        getVoices: () => [
          {
            name: "Google US English",
            voiceURI: "test-device",
            lang: "en-US",
            localService: true,
          },
        ],
        addEventListener() {},
        removeEventListener() {},
        cancel() {},
        speak(utterance) {
          window.__deviceSpeech.push(utterance.text);
          window.__pendingUtterance = utterance;
          utterance.onstart?.();
        },
      },
    });
    if (!localStorage.getItem("wally.test.voice.initialized")) {
      localStorage.setItem("wally.test.voice.initialized", "yes");
      localStorage.setItem(
        "wally.notepad.preferences.v1",
        JSON.stringify({
          voice: "test-device",
          rate: 1.35,
          onlineReading: true,
          usage: false,
          shareUsage: false,
          prefetch: false,
          inputMode: "finger",
        })
      );
    }
  });
  const page = await context.newPage();
  page.on("pageerror", error => errors.push(error.message));
  await page.route("**/api/trpc/**", async route => {
    const url = new URL(route.request().url());
    const names = decodeURIComponent(url.pathname.split("/").at(-1)).split(",");
    const raw = JSON.parse(route.request().postData() || "{}");
    const responses = [];
    for (const [index, name] of names.entries()) {
      let json = [];
      if (name === "tts.speak") {
        const input = raw.json || raw[String(index)]?.json || {};
        // Record profile/source only, never the actual Medical ID text.
        calls.push({ profile: input.profile, source: input.source });
        await wait(delayVoice);
        if (failVoice) {
          responses.push({
            error: {
              json: {
                message: "Synthetic offline voice",
                code: -32603,
                data: { code: "INTERNAL_SERVER_ERROR", httpStatus: 500 },
              },
            },
          });
          continue;
        }
        json = { audio, mimeType: "audio/wav" };
      } else if (name === "analytics.log") json = { ok: true };
      responses.push({ result: { data: { json } } });
    }
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(
        url.searchParams.has("batch") ? responses : responses[0]
      ),
    });
  });
  async function check(name, action) {
    await action();
    results.push({ name, pass: true });
    console.log(`PASS ${name}`);
  }
  await page.goto(`${base}/notepad`);
  await check(
    "Match Wally restores Brian and standard speed without changing reader consent",
    async () => {
      await page
        .getByRole("button", { name: "Notepad settings", exact: true })
        .click();
      assert.equal(
        await page.locator("#notepad-voice").inputValue(),
        "test-device"
      );
      await page
        .getByRole("button", { name: "Match Wally’s voice", exact: true })
        .click();
      assert.equal(await page.locator("#notepad-voice").inputValue(), "wally");
      assert.equal(
        await page.getByRole("slider", { name: "Speaking speed" }).inputValue(),
        "1"
      );
      const prefs = await page.evaluate(() =>
        JSON.parse(localStorage.getItem("wally.notepad.preferences.v1"))
      );
      assert.equal(prefs.onlineReading, true);
      assert.equal(prefs.usage, false);
      await page.getByRole("button", { name: "Close", exact: true }).click();
      await page.getByRole("dialog").waitFor({ state: "hidden" });
    }
  );
  await check(
    "Notepad plays the explicit Wally profile at normal full player volume",
    async () => {
      await page
        .locator("#notepad-message")
        .fill("Synthetic uniform voice check");
      await page.getByTestId("notepad-speak").click();
      await page.waitForFunction(() => window.__audioPlayback.length === 1);
      assert.deepEqual(calls.at(-1), { profile: "wally", source: "notepad" });
      assert.deepEqual(
        await page.evaluate(() => window.__audioPlayback.at(-1)),
        { rate: 1, volume: 1 }
      );
      await page.getByTestId("notepad-speak").click();
    }
  );
  await page.goto(`${base}/voice-aid`);
  await check(
    "Voice Aid identifies the same Brian profile rather than outdated Adam label",
    async () => {
      await page
        .getByRole("button", { name: /Speed & voice settings/ })
        .click();
      await page
        .getByText("Voice: Wally · Brian (ElevenLabs)", { exact: true })
        .waitFor();
    }
  );
  await page.getByRole("button", { name: /MY MEDICAL ID/ }).click();
  await check(
    "Medical ID explicitly requests Wally at the same normal rate and volume",
    async () => {
      await page
        .getByRole("button", { name: "READ TO 911 DISPATCHER" })
        .click();
      await page.waitForFunction(() => window.__audioPlayback.length === 1);
      assert.deepEqual(calls.at(-1), { profile: "wally", source: undefined });
      assert.deepEqual(
        await page.evaluate(() => window.__audioPlayback.at(-1)),
        { rate: 1, volume: 1 }
      );
      await page.getByRole("button", { name: "STOP READING" }).click();
    }
  );
  await check(
    "Medical ID announces device backup and retains Stop until actual backup completion",
    async () => {
      failVoice = true;
      await page
        .getByRole("button", { name: "READ TO 911 DISPATCHER" })
        .click();
      await page
        .getByText("Phone backup voice · sounds different from Brian", {
          exact: true,
        })
        .waitFor();
      await page
        .getByText(/Brian is unavailable\. Using your phone’s backup voice/)
        .waitFor();
      assert.equal(
        await page.getByRole("button", { name: "STOP READING" }).count(),
        1
      );
      assert.equal(await page.evaluate(() => window.__deviceSpeech.length), 1);
      await page.evaluate(() => window.__pendingUtterance.onend());
      await page
        .getByRole("button", { name: "READ TO 911 DISPATCHER" })
        .waitFor();
      failVoice = false;
    }
  );
  await check(
    "Stop before a delayed failure prevents late backup speech",
    async () => {
      failVoice = true;
      delayVoice = 600;
      const count = await page.evaluate(() => window.__deviceSpeech.length);
      await page
        .getByRole("button", { name: "READ TO 911 DISPATCHER" })
        .click();
      await page.getByRole("button", { name: "STOP READING" }).click();
      await wait(900);
      assert.equal(
        await page.evaluate(() => window.__deviceSpeech.length),
        count
      );
      failVoice = false;
      delayVoice = 0;
    }
  );
  assert.deepEqual(errors, []);
  await fs.writeFile(
    `${output}/results.json`,
    JSON.stringify(
      {
        pass: true,
        results,
        errors,
        profiles: calls,
        note: "Rendered Wally UI with synthetic audio and device-speech fixture; all database/external routes intercepted. No medical text captured in outputs or sent to a service. Not a physical Android voice comparison.",
      },
      null,
      2
    )
  );
  console.log(`ALL ${results.length} CHECKS PASSED`);
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  await browser.close();
}
