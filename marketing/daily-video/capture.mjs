// Captures real ProofMyAI screens from a local build for the daily video.
// Usage: node capture.mjs <outDir> <shots.json>
// shots.json: [{ "path": "/chatbot", "text": "sale item", "out": "wrong.png" }, { "path": "", "out": "overview.png" }]
// "path" is relative to the demo project; "text" screenshots the nearest card or row containing it (else the whole viewport).
// Needs the app running on :3998 with a fresh DATABASE_PATH (see README.md).
import { createRequire } from "module";
const require = createRequire("/opt/node22/lib/node_modules/");
const { chromium } = require("playwright");
const fs = require("fs");
const [out, shotsFile] = process.argv.slice(2);
const shots = JSON.parse(fs.readFileSync(shotsFile, "utf8"));
const b = await chromium.launch({ executablePath: "/opt/pw-browsers/chromium" });
const p = await (await b.newContext({ viewport: { width: 900, height: 1100 }, deviceScaleFactor: 2, colorScheme: "light" })).newPage();
const email = "owner@acme-shop.co.uk", pw = "Blue-Harbor-7291!x";
await p.goto("http://localhost:3998/signup");
await p.fill("#company", "Acme Shop"); await p.fill("#email", email); await p.fill("#password", pw);
await p.click("button[type=submit]"); await p.waitForTimeout(2500);
if (!p.url().includes("/app")) { await p.goto("http://localhost:3998/login"); await p.fill("#email", email); await p.fill("#password", pw); await p.click("button[type=submit]"); await p.waitForTimeout(2500); }
await p.goto("http://localhost:3998/app/p/1"); await p.waitForTimeout(1000);
const demo = p.getByText(/try with demo data|open the demo/i).first();
if (await demo.count()) { await demo.click(); await p.waitForURL(/\/app\/p\/[2-9]/, { timeout: 20000 }); }
const base = (p.url().match(/\/app\/p\/\d+/) || ["/app/p/2"])[0];
for (const s of shots) {
  if (s.path.startsWith("/chatbot/audit")) {
    // The live-tracking audit has the most varied answers.
    const href = await p.goto(`http://localhost:3998${base}/chatbot`).then(() => p.locator("a[href*='/chatbot/audit/']").first().getAttribute("href"));
    await p.goto(`http://localhost:3998${href}${s.query ?? ""}`); // "query": e.g. "?v=fact" for a filter
  } else await p.goto(`http://localhost:3998${s.own ? "/app/p/1" : base}${s.path}`); // "own": the new account's own project (real defaults) instead of the demo
  // "width": capture at a narrower viewport (e.g. 520) so dense cards wrap like on a phone and stay readable in a vertical video.
  await p.setViewportSize({ width: s.width ?? 900, height: 1100 }); await p.waitForTimeout(1200);
  for (const step of s.before ?? []) { await p.locator(step.fill ? step.selector : `text=${step.click}`).first()[step.fill ? "fill" : "click"](step.fill ?? undefined); await p.waitForTimeout(1200); }
  let target = null;
  if (s.selector) target = p.locator(s.selector).first();
  else if (s.text) {
    const el = p.getByText(new RegExp(s.text, "i")).first();
    if (await el.count()) { const up = el.locator("xpath=ancestor::*[self::tr or contains(@class,'card') or contains(@class,'item')][1]"); target = (await up.count()) ? up : el; }
  }
  if (target && await target.count()) { await target.scrollIntoViewIfNeeded(); await target.screenshot({ path: `${out}/${s.out}` }); }
  else await p.screenshot({ path: `${out}/${s.out}` });
  console.log("captured", s.out, target ? "element" : "viewport");
}
await b.close();
