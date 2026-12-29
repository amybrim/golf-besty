import assert from "node:assert/strict";
import fs from "node:fs/promises";
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || "playwright");
const base = process.env.WALLY_TEST_URL || "http://127.0.0.1:3000";
const output = process.env.WALLY_TEST_OUTPUT || "/tmp/wally-notepad-live";
await fs.mkdir(output, { recursive: true });
const browser = await chromium.launch({ headless: true, args: ["--no-sandbox", "--autoplay-policy=no-user-gesture-required"] });
try {
  const page = await browser.newPage({ viewport: { width: 1180, height: 820 } });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto(`${base}/notepad`);
  await page.getByRole("button", { name: "Set up reader" }).click();
  await page.getByRole("button", { name: "Allow online reading", exact: true }).click();
  await page.getByRole("dialog").waitFor({ state: "hidden" });
  await page.waitForTimeout(250);
  const strokes = [[[40,45],[40,60],[40,80],[40,105]], [[40,73],[55,73],[75,73]], [[75,45],[75,60],[75,80],[75,105]], [[110,72],[110,85],[110,105]], [[110,51],[111,51]]];
  const canvas = page.locator("canvas");
  const rect = await canvas.boundingBox();
  const started = Date.now();
  for (const points of strokes) {
    await page.mouse.move(rect.x + points[0][0], rect.y + points[0][1]); await page.mouse.down();
    for (const [x,y] of points.slice(1)) await page.mouse.move(rect.x+x,rect.y+y);
    await page.mouse.up();
  }
  await page.waitForFunction(() => document.querySelector("#notepad-message").value.trim().length > 0, undefined, { timeout: 15000 });
  const message = await page.locator("#notepad-message").inputValue();
  const handwritingElapsedMs = Date.now()-started;
  await page.evaluate(() => window.getSelection()?.removeAllRanges());
  console.log("Actual online handwriting result:", message, "elapsed_ms:", handwritingElapsedMs);
  await page.screenshot({ path: `${output}/wally-notepad-live-tablet.png` });
  // This short phrase uses the real existing Brian voice. No audio fixtures or API interception.
  await page.locator("#notepad-message").fill("Ready when you are.");
  const voiceStart = Date.now();
  await page.getByTestId("notepad-speak").click();
  await page.waitForFunction(() => JSON.parse(localStorage.getItem("wally.notepad.notes.v1") || "[]").some(n => n.text === "Ready when you are."), undefined, { timeout: 20000 });
  const voiceMs = Date.now()-voiceStart;
  await page.getByTestId("notepad-speak").click();
  await page.getByRole("button", { name: "Show full screen", exact: true }).click();
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${output}/wally-notepad-show.png` });
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await page.setViewportSize({ width: 360, height: 800 });
  await page.waitForTimeout(200);
  await page.screenshot({ path: `${output}/wally-notepad-live-phone.png` });
  assert.deepEqual(errors, []);
  await fs.writeFile(`${output}/results.json`, JSON.stringify({ pass:true, message, handwritingElapsedMs, voiceMs, errors, actualServices:true, physicalDevice:false, note:"Synthetic Hi-like mouse strokes and one short Brian phrase. Google Input Tools experimental web endpoint; real audio playback in Chromium, not an accuracy benchmark." }, null, 2));
  console.log("Real Brian audio played and saved; elapsed_ms:", voiceMs);
} finally { await browser.close(); }
