/**
 * Browser-environment end-to-end test: runs the REAL production bundle
 * (dist/) inside happy-dom (DOM + WebSocket) against a live devnet node and
 * verifies rendering plus the interactive flows (block modal, account
 * search, height search).
 *
 * Usage: node scripts/e2e-browser-dom.mjs <ws-url>
 * Requires: `npm run build` first (loads dist/), `happy-dom` installed.
 */
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { Window } from "happy-dom";

const wsUrl = process.argv[2] ?? "ws://127.0.0.1:9944";

const dist = path.resolve(process.cwd(), "dist");
const html = fs.readFileSync(path.join(dist, "index.html"), "utf8");
const assetMatch = html.match(/src="(\/assets\/index-[^"]+\.js)"/);
if (!assetMatch) {
  console.error("FAIL: production bundle not found — run `npm run build` first");
  process.exit(1);
}
const bundlePath = path.join(dist, assetMatch[1]);

const window = new Window({ url: "http://localhost:5173/" });
const document = window.document;
document.body.innerHTML = '<div id="root"></div>';

// Expose the browser globals the React bundle expects at import time.
globalThis.window = window;
globalThis.document = document;
Object.defineProperty(globalThis, "navigator", {
  value: window.navigator,
  configurable: true,
});
globalThis.location = window.location;
globalThis.HTMLElement = window.HTMLElement;
globalThis.HTMLInputElement = window.HTMLInputElement;
globalThis.Element = window.Element;
globalThis.Node = window.Node;
globalThis.customElements = window.customElements;
globalThis.getComputedStyle = window.getComputedStyle;
globalThis.requestAnimationFrame = (cb) => setTimeout(() => cb(Date.now()), 16);
globalThis.cancelAnimationFrame = (id) => clearTimeout(id);
globalThis.WebSocket = window.WebSocket;
// Point the bundle at the devnet under test (overrides the baked-in default).
globalThis.__PQCHAIN_RPC_WS__ = wsUrl;

await import(pathToFileURL(bundlePath).href);

// Wait for the connect + overview + recent-window backfill round-trips.
await new Promise((r) => setTimeout(r, 12000));

const results = [];
const check = (label, ok) => results.push([label, ok]);
const bodyText = () => document.body.textContent ?? "";

// --- Rendered dashboard -----------------------------------------------------
let text = bodyText();
check("Live RPC badge rendered", /Live RPC/.test(text));
check("Latest Block KPI rendered", /Latest Block/.test(text) && /#\d+/.test(text));
check("Total Issuance KPI rendered", /Total Issuance/.test(text));
check("BTC Light Client Tip card rendered", /BTC Light Client Tip/.test(text));
check("Active BTC Stakes card rendered", /Active BTC Stakes/.test(text));
check("Blocks table rendered", /Latest PQC-PoW Blocks/.test(text));
check("block rows have height+miner", /#\d{3,}/.test(text) && /0x[0-9a-f]{8}…/.test(text));
check("Extrinsics table rendered", /Recent Extrinsics \(ML-DSA-65\)/.test(text));
check("timestamp.set inherent decoded", /timestamp\.set/.test(text));
check("Success badges rendered", /Success/.test(text));

// --- Block detail modal -----------------------------------------------------
const firstRow = document.querySelector("tbody tr");
firstRow?.dispatchEvent(new window.MouseEvent("click", { bubbles: true }));
await new Promise((r) => setTimeout(r, 800));
text = bodyText();
check("block modal opens on row click", text.includes("PQC-PoW Details"));
check("modal shows PreDigest author", text.includes("PreDigest.author_id"));
check("modal shows PoW nonce", text.includes("PoW Nonce"));
// Grab the full miner account id while the modal is open.
const minerDt = Array.from(document.querySelectorAll("dt")).find((d) =>
  d.textContent?.startsWith("Miner")
);
const minerHex = minerDt?.nextElementSibling?.textContent
  ?.match(/0x[0-9a-f]{64}/i)?.[0];
// close via the modal's icon-only button (last button inside the modal)
const modalButtons = Array.from(
  document.querySelectorAll('div.fixed.inset-0 button')
);
modalButtons[modalButtons.length - 1]?.click();
await new Promise((r) => setTimeout(r, 400));

// --- Account search for the miner (extracted from the modal) ----------------
const input = document.querySelector('input[placeholder*="Block"]');
if (input && minerHex) {
  const nativeSetter = Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype,
    "value"
  ).set;
  nativeSetter.call(input, minerHex);
  input.dispatchEvent(new window.Event("input", { bubbles: true }));
  await new Promise((r) => setTimeout(r, 100)); // let React flush the state
  input.closest("form")?.requestSubmit();
  await new Promise((r) => setTimeout(r, 3000));
  text = bodyText();
  check("account search renders card", /Free Balance/.test(text));
  check("account card shows miner hex", text.includes(minerHex));
}

// --- Height search for an ancient (state-pruned) block ----------------------
const input2 = document.querySelector('input[placeholder*="Block"]');
if (input2) {
  const nativeSetter = Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype,
    "value"
  ).set;
  nativeSetter.call(input2, "1");
  input2.dispatchEvent(new window.Event("input", { bubbles: true }));
  await new Promise((r) => setTimeout(r, 100));
  input2.closest("form")?.requestSubmit();
  await new Promise((r) => setTimeout(r, 4000));
  text = bodyText();
  check(
    "height search opens ancient-block modal",
    text.includes("PQC-PoW Details")
  );
}

let failed = 0;
for (const [label, ok] of results) {
  console.log(`${ok ? "PASS" : "FAIL"}: ${label}`);
  if (!ok) failed += 1;
}
if (failed > 0) {
  console.log("--- body text sample ---");
  console.log(bodyText().slice(0, 800));
}
process.exit(failed ? 1 : 0);
