// Drives a headless Chrome through the DevTools protocol, for the changelog screenshots and checks.
// No dependencies: Node's built-in fetch and WebSocket (Node 22+). Port: CDP_PORT (default 9333).
//
//   node scripts/changelog/cdp.mjs launch <profile dir>         start headless Chrome (1600x1000 window, 1.5x scale)
//   node scripts/changelog/cdp.mjs stop                         close it
//   node scripts/changelog/cdp.mjs nav <url>                    open a page and wait for it
//   node scripts/changelog/cdp.mjs eval "<js>"                  run JS in the page (wrap it in (()=>{...})() to avoid
//                                                               redeclaring const between calls; promises are awaited)
//   node scripts/changelog/cdp.mjs click <selector|x,y> [n]     real mouse click on the n-th visible match, in CSS px
//   node scripts/changelog/cdp.mjs drag <x1,y1> <x2,y2>          press, move and release (pan a canvas), in CSS px
//   node scripts/changelog/cdp.mjs hover <x,y>                  move the mouse there (hover states)
//   node scripts/changelog/cdp.mjs shot <file.webp|png> [x,y,w,h] [quality]   screenshot, or a crop in CSS px
//   node scripts/changelog/cdp.mjs check <url>                  load a page, all images eagerly; print console errors,
//                                                               exceptions and broken images as JSON; exit 1 on any
//   node scripts/changelog/cdp.mjs mshot <url> <w> <h> <file.png> [js]   same connection: emulate a phone, load, run js, shoot
//
// The page state of the viewer lives in localStorage (flowbrain.pedido): clear it to start from an empty agent panel.
import fs from "node:fs";
import { spawn, execSync } from "node:child_process";

const PORT = Number(process.env.CDP_PORT ?? 9333);
const [, , cmd, ...a] = process.argv;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

if (cmd === "launch") {
  const chrome = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
  if (!a[0]) { console.error("usage: cdp.mjs launch <profile dir>"); process.exit(2); }
  const p = spawn(chrome, ["--headless=new", `--remote-debugging-port=${PORT}`, `--user-data-dir=${a[0]}`, "--window-size=1600,1000",
    "--force-device-scale-factor=1.5", "--hide-scrollbars", "--no-first-run", "--no-default-browser-check", "about:blank"], { detached: true, stdio: "ignore" });
  p.unref();
  for (let i = 0; i < 40; i++) { try { await fetch(`http://127.0.0.1:${PORT}/json/version`); console.log(`chrome on ${PORT} (pid ${p.pid})`); process.exit(0); } catch { await sleep(250); } }
  console.error("chrome did not start"); process.exit(1);
}
if (cmd === "stop") {
  try { execSync(`pkill -f "remote-debugging-port=${PORT}"`); } catch { /* already closed */ }
  console.log("stopped"); process.exit(0);
}

const list = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
const target = list.find((x) => x.type === "page");
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener("open", r));
let id = 0; const pending = new Map();
ws.addEventListener("message", (m) => { const d = JSON.parse(m.data); if (d.id && pending.has(d.id)) { pending.get(d.id)(d); pending.delete(d.id); } });
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
const evaluate = async (expression) => (await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true })).result;
const EAGER = "(async()=>{document.documentElement.style.scrollBehavior='auto';const i=[...document.images];i.forEach(x=>x.loading='eager');await Promise.all(i.map(x=>x.complete?0:new Promise(r=>{x.onload=x.onerror=r})));return i.filter(x=>!x.naturalWidth).map(x=>x.getAttribute('src'))})()";
let code = 0;

if (cmd === "eval") {
  const r = await evaluate(a[0]);
  console.log(JSON.stringify(r?.result?.value ?? r?.exceptionDetails?.exception?.description ?? r, null, 1));
} else if (cmd === "nav") {
  await send("Page.navigate", { url: a[0] }); await sleep(2500); console.log("ok");
} else if (cmd === "click") {
  let x, y;
  if (/^\d+,\d+$/.test(a[0])) [x, y] = a[0].split(",").map(Number);
  else {
    const r = await evaluate(`(() => { const e = [...document.querySelectorAll(${JSON.stringify(a[0])})].filter(e=>e.offsetParent!==null||e.getClientRects().length)[${+(a[1] ?? 0)}]; if (!e) return null; e.scrollIntoView({block:"center"}); const b = e.getBoundingClientRect(); return [b.x + b.width/2, b.y + b.height/2]; })()`);
    const v = r.result.value; if (!v) { console.error("not found:", a[0]); process.exit(1); } [x, y] = v;
  }
  for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) await send("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 });
  console.log("click", Math.round(x), Math.round(y));
} else if (cmd === "drag" || cmd === "hover") {
  // drag x1,y1 x2,y2: press, move in steps and release (to pan a canvas). hover x,y: move the mouse there.
  const [x1, y1] = a[0].split(",").map(Number);
  await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: x1, y: y1 });
  if (cmd === "drag") {
    const [x2, y2] = a[1].split(",").map(Number);
    await send("Input.dispatchMouseEvent", { type: "mousePressed", x: x1, y: y1, button: "left", buttons: 1, clickCount: 1 });
    for (let i = 1; i <= 12; i++) await send("Input.dispatchMouseEvent", { type: "mouseMoved", x: x1 + ((x2 - x1) * i) / 12, y: y1 + ((y2 - y1) * i) / 12, button: "left", buttons: 1 });
    await send("Input.dispatchMouseEvent", { type: "mouseReleased", x: x2, y: y2, button: "left", buttons: 0, clickCount: 1 });
  }
  await sleep(300); console.log(cmd, a.join(" "));
} else if (cmd === "shot") {
  const p = { format: a[0].endsWith(".png") ? "png" : "webp", quality: +(a[2] ?? 88), captureBeyondViewport: false };
  if (a[1] && a[1] !== "-") {
    const [x, y, w, h] = a[1].split(",").map(Number);
    const sc = (await evaluate("[scrollX, scrollY]")).result.value;
    p.clip = { x: x + sc[0], y: y + sc[1], width: w, height: h, scale: 1 }; p.captureBeyondViewport = true;
  }
  const r = await send("Page.captureScreenshot", p);
  fs.writeFileSync(a[0], Buffer.from(r.result.data, "base64")); console.log(a[0], fs.statSync(a[0]).size);
} else if (cmd === "check") {
  const errors = [];
  ws.addEventListener("message", (m) => {
    const d = JSON.parse(m.data);
    if (d.method === "Runtime.consoleAPICalled" && /error|warn/.test(d.params.type)) errors.push(d.params.type + ": " + d.params.args.map((x) => x.value ?? x.description).join(" "));
    if (d.method === "Runtime.exceptionThrown") errors.push("exception: " + d.params.exceptionDetails.text);
    if (d.method === "Log.entryAdded" && /error|warning/.test(d.params.entry.level)) errors.push("log: " + d.params.entry.text + " " + (d.params.entry.url ?? ""));
  });
  await send("Runtime.enable"); await send("Log.enable");
  await send("Page.navigate", { url: a[0] }); await sleep(2500);
  const broken = (await evaluate(EAGER)).result.value ?? [];
  await sleep(500);
  const info = (await evaluate("({images: document.images.length, lang: document.documentElement.lang, title: document.title})")).result.value;
  console.log(JSON.stringify({ url: a[0], ...info, broken, errors }));
  if (broken.length || errors.length) code = 1;
} else if (cmd === "mshot") {
  await send("Emulation.setDeviceMetricsOverride", { width: +a[1], height: +a[2], deviceScaleFactor: 2, mobile: true });
  await send("Page.navigate", { url: a[0] }); await sleep(2500);
  await evaluate(EAGER);
  if (a[4]) await evaluate(a[4]);
  await sleep(800);
  const info = (await evaluate("({scrollWidth: document.documentElement.scrollWidth, width: innerWidth})")).result.value;
  const r = await send("Page.captureScreenshot", { format: "png" });
  fs.writeFileSync(a[3], Buffer.from(r.result.data, "base64"));
  await send("Emulation.clearDeviceMetricsOverride");
  console.log(a[3], JSON.stringify(info));
} else {
  console.error("unknown command; see the header of scripts/changelog/cdp.mjs"); code = 2;
}
ws.close(); process.exit(code);
