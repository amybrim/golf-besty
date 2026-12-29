import assert from "node:assert/strict";
import fs from "node:fs/promises";
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || "playwright");
const base = process.env.WALLY_TEST_URL || "http://127.0.0.1:3000";
const output = process.env.WALLY_TEST_OUTPUT || "/tmp/wally-notepad-e2e";
await fs.mkdir(output, { recursive: true });
const browser = await chromium.launch({ headless: true, args: ["--no-sandbox", "--autoplay-policy=no-user-gesture-required"] });
const results = [];
const wait = ms => new Promise(r => setTimeout(r, ms));
function wav() {
  const bytes = Buffer.alloc(44 + 16000 * 2 * 2); // Two-second silent WAV, never personal speech.
  bytes.write("RIFF", 0); bytes.writeUInt32LE(bytes.length - 8, 4); bytes.write("WAVEfmt ", 8); bytes.writeUInt32LE(16, 16); bytes.writeUInt16LE(1, 20); bytes.writeUInt16LE(1, 22); bytes.writeUInt32LE(16000, 24); bytes.writeUInt32LE(32000, 28); bytes.writeUInt16LE(2, 32); bytes.writeUInt16LE(16, 34); bytes.write("data", 36); bytes.writeUInt32LE(bytes.length - 44, 40);
  return bytes.toString("base64");
}
const audio = wav();
let recognitionCalls = 0, voiceCalls = 0, analyticsCalls = 0, delayRecognition = 0, delayVoice = 0;
let candidates = ["hi Muse how is your day?", "hi Muse how was your day?"];
let failRecognition = false;
const context = await browser.newContext({ viewport: { width: 360, height: 800 }, deviceScaleFactor: 1, hasTouch: true });
const page = await context.newPage();
const errors = [];
page.on("pageerror", error => errors.push(error.message));
await page.route("**/api/trpc/**", async route => {
  const url = new URL(route.request().url());
  const names = decodeURIComponent(url.pathname.split("/").at(-1)).split(",");
  const responses = [];
  for (const name of names) {
    let json = [];
    if (name === "notepad.recognize") {
      recognitionCalls++;
      await wait(delayRecognition);
      if (failRecognition) {
        responses.push({ error: { json: { message: "Synthetic reader outage", code: -32603, data: { code: "INTERNAL_SERVER_ERROR", httpStatus: 500 } } } });
        continue;
      }
      json = { candidates, engine: "google-input-tools" };
    } else if (name === "tts.speak") {
      voiceCalls++;
      await wait(delayVoice);
      json = { audio, mimeType: "audio/wav" };
    } else if (name === "analytics.log") { analyticsCalls++; json = { ok: true }; }
    // All database-bearing and unrelated services are isolated. No live database writes.
    responses.push({ result: { data: { json } } });
  }
  await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(url.searchParams.has("batch") ? responses : responses[0]) });
});
async function check(name, fn) { await fn(); results.push({ name, pass: true }); console.log(`PASS ${name}`); }
async function stroke(type = "touch", xOffset = 0) {
  await page.locator("canvas").evaluate((canvas, { type, xOffset }) => {
    const r = canvas.getBoundingClientRect();
    const id = Math.floor(Math.random() * 10000) + 1;
    const event = (name, x, y) => canvas.dispatchEvent(new PointerEvent(name, { bubbles: true, cancelable: true, pointerId: id, pointerType: type, isPrimary: true, button: 0, buttons: name === "pointerup" ? 0 : 1, width: 8, height: 8, clientX: r.left + x + xOffset, clientY: r.top + y }));
    event("pointerdown", 50, 40); event("pointermove", 65, 60); event("pointermove", 80, 40); event("pointerup", 85, 45);
  }, { type, xOffset });
}
async function closeSheet() { await page.getByRole("button", { name: "Close", exact: true }).last().click(); await page.getByRole("dialog").waitFor({ state: "hidden" }); }
async function geometry(width, height) {
  await page.setViewportSize({ width, height }); await wait(150);
  const info = await page.evaluate(() => {
    const dock = document.querySelector('[data-testid="notepad-dock"]').getBoundingClientRect();
    const canvas = document.querySelector("canvas").getBoundingClientRect();
    const speak = document.querySelector('[data-testid="notepad-speak"]');
    return { dock: { top: dock.top, bottom: dock.bottom, left: dock.left, right: dock.right }, canvas: { width: canvas.width, height: canvas.height }, overflow: document.documentElement.scrollWidth > window.innerWidth, speakWhiteSpace: getComputedStyle(speak).whiteSpace };
  });
  assert.ok(info.canvas.width > 100 && info.canvas.height >= 95, JSON.stringify(info));
  assert.ok(info.dock.bottom <= height + 1 && info.dock.top > 0, JSON.stringify(info));
  assert.ok(info.dock.right <= width && info.dock.left >= 0, JSON.stringify(info));
  assert.equal(info.overflow, false, JSON.stringify(info));
  assert.equal(info.speakWhiteSpace, "nowrap");
}
try {
  await page.goto(`${base}/notepad`);
  await page.getByRole("heading", { name: "Notepad", exact: true }).waitFor();
  await page.getByText("Online reading off", { exact: true }).waitFor();
  await check("phone menu contains Notepad and all existing routes", async () => {
    await page.getByRole("button", { name: "Open menu", exact: true }).click();
    const menu = page.locator("aside:visible");
    for (const name of ["Home", "Notepad", "Talk to Wally", "Wally vs Jamie", "The Locker Room", "Tournaments", "My Game", "Golf Trivia", "Wally's Memory", "From the Family", "Voice Aid", "Market Odds"]) assert.ok(await menu.getByRole("link", { name, exact: true }).count(), name);
    await menu.getByRole("link", { name: "Notepad", exact: true }).click();
  });
  await check("real nonzero pad; pinned one-line Speak at 320, 360 and tablet sizes", async () => {
    for (const [w, h] of [[320, 568], [360, 800], [390, 844], [768, 1024], [1180, 820]]) await geometry(w, h);
    await page.screenshot({ path: `${output}/wally-notepad-tablet.png` });
    await geometry(360, 800);
  });
  await check("no handwriting or voice requests before permission/gesture", async () => {
    await stroke(); await wait(1000);
    assert.equal(recognitionCalls, 0); assert.equal(voiceCalls, 0); assert.equal(analyticsCalls, 0);
  });
  await check("online permission enables whole-pad reading and alternatives", async () => {
    await page.getByRole("button", { name: "Set up reader" }).click();
    await page.getByRole("button", { name: "Allow online reading", exact: true }).click();
    await page.waitForFunction(() => document.querySelector("#notepad-message").value === "Hi Muse how is your day?");
    assert.equal(recognitionCalls, 1);
    await page.getByRole("button", { name: "Hi Muse how was your day?", exact: true }).waitFor();
  });
  await check("manual correction survives new handwriting and explicit new-writing action", async () => {
    await page.locator("#notepad-message").fill("Hi Amy, how are you?");
    candidates = ["hi Muse how is your day today?", "hi Amy how is your day?"];
    await stroke("pen", 15);
    await page.getByRole("button", { name: "Use new writing: Hi Muse how is your day today?", exact: true }).waitFor();
    assert.equal(await page.locator("#notepad-message").inputValue(), "Hi Amy, how are you?");
    await page.getByRole("button", { name: "Hi Amy how is your day?", exact: true }).click();
    assert.equal(await page.locator("#notepad-message").inputValue(), "Hi Amy how is your day?");
    await page.screenshot({ path: `${output}/wally-notepad-phone.png` });
  });
  await check("Undo removes one stroke and protects corrected text", async () => {
    await page.getByRole("button", { name: "Undo last stroke", exact: true }).click(); await wait(1000);
    assert.equal(await page.locator("#notepad-message").inputValue(), "Hi Amy how is your day?");
    assert.equal(await page.getByRole("button", { name: "Undo last stroke", exact: true }).isEnabled(), true);
  });
  await check("Speak uses existing Wally profile and saves only after audio starts", async () => {
    await page.getByTestId("notepad-speak").click();
    await page.waitForFunction(() => JSON.parse(localStorage.getItem("wally.notepad.notes.v1") || "[]").length === 1);
    assert.ok(voiceCalls >= 1);
    await page.getByTestId("notepad-speak").click();
    const notes = await page.evaluate(() => JSON.parse(localStorage.getItem("wally.notepad.notes.v1")));
    assert.equal(notes[0].text, "Hi Amy how is your day?");
  });
  await check("Quick notes restores/replays; cached audio makes no new request", async () => {
    const before = voiceCalls;
    await page.getByRole("button", { name: /^Quick notes,/ }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Hi Amy how is your day?", exact: true }).click();
    await wait(300); assert.equal(voiceCalls, before);
    await page.getByTestId("notepad-speak").click();
  });
  await check("Show is full-screen and supports close/Stop", async () => {
    await page.getByRole("button", { name: "Show full screen", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("heading", { name: "Your words" }).waitFor();
    await wait(350);
    const rect = await dialog.boundingBox(); assert.ok(rect.width >= 359 && rect.height >= 799);
    await closeSheet();
    assert.equal(await page.getByTestId("notepad-speak").innerText(), "Speak");
  });
  await check("Stop discards delayed server audio and does not save an unspoken note", async () => {
    delayVoice = 1200;
    await page.locator("#notepad-message").fill("Synthetic cancellation test");
    const before = await page.evaluate(() => JSON.parse(localStorage.getItem("wally.notepad.history.v1")).length);
    await page.getByTestId("notepad-speak").click();
    await page.getByTestId("notepad-speak").click();
    await wait(1500);
    assert.equal(await page.getByTestId("notepad-speak").innerText(), "Speak");
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("wally.notepad.history.v1")).length), before);
    delayVoice = 0;
  });
  await check("timed-out audio expires its pending task and allows a fresh retry", async () => {
    delayVoice = 17000;
    await page.locator("#notepad-message").fill("Synthetic timeout retry");
    const before = voiceCalls;
    await page.getByTestId("notepad-speak").click();
    await page.waitForFunction(() => document.querySelector('[data-testid="notepad-speak"]').innerText === "Speak", undefined, { timeout: 20000 });
    await wait(2300); // Let the old fixture return; it must not poison or populate the cache.
    delayVoice = 0;
    await page.getByTestId("notepad-speak").click();
    await page.waitForFunction(() => JSON.parse(localStorage.getItem("wally.notepad.notes.v1") || "[]").some(n => n.text === "Synthetic timeout retry"));
    assert.equal(voiceCalls, before + 2);
    await page.getByTestId("notepad-speak").click();
  });
  await check("Erase discards delayed recognition and clears ink/text", async () => {
    delayRecognition = 1200; candidates = ["stale result"];
    await stroke(); await wait(750);
    await page.getByRole("button", { name: "Erase pad and message", exact: true }).click();
    await wait(1400);
    assert.equal(await page.locator("#notepad-message").inputValue(), "");
    assert.equal(await page.getByRole("button", { name: "Undo last stroke", exact: true }).isEnabled(), false);
    delayRecognition = 0;
  });
  await check("recognition failure retains typed correction and provides retry", async () => {
    failRecognition = true;
    await page.locator("#notepad-message").fill("Keep my correction"); await stroke();
    await page.getByRole("button", { name: "Try again", exact: true }).waitFor();
    assert.equal(await page.locator("#notepad-message").inputValue(), "Keep my correction");
    failRecognition = false;
  });
  await check("phone landscape retains all dock controls", async () => {
    await geometry(800, 360);
    await page.getByRole("button", { name: "Erase pad and message", exact: true }).click();
    await geometry(360, 800);
  });
  await check("simulated phone keyboard keeps the action dock above the keyboard", async () => {
    await page.evaluate(() => {
      Object.defineProperty(window.visualViewport, "height", { configurable: true, value: 500 });
      window.visualViewport.dispatchEvent(new Event("resize"));
    });
    await wait(150);
    const bottom = await page.getByTestId("notepad-dock").evaluate(el => el.getBoundingClientRect().bottom);
    assert.ok(bottom <= 500, String(bottom));
    await page.evaluate(() => { delete window.visualViewport.height; window.visualViewport.dispatchEvent(new Event("resize")); });
    await geometry(360, 800);
  });
  await check("usage permissions are separate, off by default, and action-only", async () => {
    assert.equal(analyticsCalls, 0);
    await page.getByRole("button", { name: "Notepad settings", exact: true }).click();
    const counts = page.getByRole("checkbox", { name: /^Keep usage counts/ });
    const share = page.getByRole("checkbox", { name: /^Share future button-use counts/ });
    assert.equal(await counts.isChecked(), false); assert.equal(await share.isChecked(), false);
    await counts.check(); await share.check(); await closeSheet();
    await page.locator("#notepad-message").fill("Anonymous count test"); await wait(200);
    assert.ok(analyticsCalls > 0);
    const counters = await page.evaluate(() => localStorage.getItem("wally.notepad.counters.v1"));
    assert.ok(!counters.includes("Anonymous count test"));
  });
  await check("notes survive reload and appear as local user messages in Chat", async () => {
    await page.reload(); await page.getByRole("heading", { name: "Notepad", exact: true }).waitFor();
    await page.getByRole("button", { name: /^Quick notes,/ }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Hi Amy how is your day?", exact: true }).waitFor();
    await closeSheet();
    await page.getByRole("button", { name: "Open menu", exact: true }).click();
    await page.locator("aside:visible").getByRole("link", { name: "Talk to Wally", exact: true }).click();
    await page.getByText("Hi Amy how is your day?", { exact: true }).first().waitFor();
    await page.getByRole("button", { name: /Hear it again.*Notepad/ }).first().waitFor();
  });
  assert.deepEqual(errors, []);
  await fs.writeFile(`${output}/results.json`, JSON.stringify({ pass: true, results, errors, recognitionCalls, voiceCalls, analyticsCalls, note: "Viewport simulations and synthetic strokes/audio; not a physical Android test or an accuracy benchmark. All database endpoints intercepted." }, null, 2));
  console.log(`ALL ${results.length} CHECKS PASSED`);
} catch (error) {
  await page.screenshot({ path: `${output}/failure.png` }).catch(() => {});
  await fs.writeFile(`${output}/failure.json`, JSON.stringify({ results, errors, error: String(error), url: page.url() }, null, 2));
  console.error(error); process.exitCode = 1;
} finally { await browser.close(); }
