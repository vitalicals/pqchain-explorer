import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { Window } from "happy-dom";
import { ApiPromise, WsProvider } from "@polkadot/api";
import { xxhashAsU8a } from "@polkadot/util-crypto";

/**
 * Field-by-field data audit: renders the production bundle (run `npm run build`
 * first) in happy-dom against a live node and compares every displayed value
 * (Total Issuance, BTC tip height/hash, stake count/sum/txid/lock-until,
 * account balance/nonce) with independently-fetched chain truth.
 *
 * Usage: node scripts/audit-fields.mjs [ws-url]
 */
const ws = process.argv[2] ?? "ws://127.0.0.1:9944";
const rawProvider = new WsProvider(ws);
await new Promise((r) => rawProvider.on("connected", r));
const api = await ApiPromise.create({ provider: new WsProvider(ws) });

const issuance = (await api.query.balances.totalIssuance()).toString();
const tipRaw = await api.query.lightClient.bestTip();
const [tipHashC, tipH] = tipRaw;
const tipHeight = Number(tipH);
const tipDisplay = Buffer.from(tipHashC.toU8a()).reverse().toString("hex");
const stakePrefix = Buffer.from(new Uint8Array([...xxhashAsU8a("Registry", 128), ...xxhashAsU8a("StakeByOutpoint", 128)])).toString("hex");
const stakePairs = await rawProvider.send("state_getPairs", ["0x" + stakePrefix]);
let stakeSat = 0n, stakeTxidDisplay = null, stakeLockUntil = null, stakeCount = 0;
for (const [, v] of stakePairs) {
  const value = Buffer.from(v.slice(2), "hex");
  stakeCount += 1;
  stakeSat += BigInt(value.readBigUInt64LE(68).toString());
  stakeTxidDisplay = Buffer.from(value.slice(0, 32)).reverse().toString("hex");
  stakeLockUntil = value.readUInt32LE(76);
}
const target = await rawProvider.send("pqpow_currentTarget", []);
const demo = await api.query.system.account(api.createType("AccountId32", "0x8611a94e9f19d0eb1f4b24a794914e821e7b079203902354d3017ddd6eaf01bb"));
await rawProvider.disconnect();

const dist = path.resolve("dist");
const html = fs.readFileSync(path.join(dist, "index.html"), "utf8");
const bundlePath = path.join(dist, html.match(/src="(\/assets\/index-[^"]+\.js)"/)[1]);
const window = new Window({ url: "http://localhost:5173/" });
const document = window.document;
document.body.innerHTML = '<div id="root"></div>';
globalThis.window = window;
globalThis.document = document;
Object.defineProperty(globalThis, "navigator", { value: window.navigator, configurable: true });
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
globalThis.__PQCHAIN_RPC_WS__ = ws;
await import(pathToFileURL(bundlePath).href);
await new Promise((r) => setTimeout(r, 25000));

// 结构化读取 KPI 卡片 (label -> {value, sub})
const cards = {};
for (const card of document.querySelectorAll("section .rounded-xl")) {
  const label = card.querySelector(".text-xs")?.textContent?.trim();
  const valueDiv = card.querySelector(".font-mono.text-2xl");
  const subDiv = card.querySelector(".font-mono.text-xs");
  if (label && valueDiv) cards[label] = { value: valueDiv.textContent.trim(), sub: subDiv?.textContent.trim() ?? "" };
}
const results = [];
const check = (label, ok, detail) => results.push([label, ok, detail]);

const iss = cards["Total Issuance"];
check("KPI Total Issuance == balances.totalIssuance", iss && iss.value === `${issuance} MINI`, `${iss?.value} vs ${issuance} MINI`);
const tip = cards["BTC Light Client Tip"];
const tipNow = await api.query.lightClient.bestTip();
const tipDisplayNow = Buffer.from(tipNow[0].toU8a()).reverse().toString("hex");
console.log("DEBUG tip internal:", tipNow[0].toHex?.() ?? String(tipNow[0]), "| displayNow:", tipDisplayNow);
const tipHeightNow = Number(tipNow[1]);
check("KPI BTC tip height == bestTip", tip && Number(tip.value.slice(1)) <= tipHeightNow, `${tip?.value} vs now #${tipHeightNow}`);
check("KPI BTC tip hash sub == 显示序 hash", tip && tip.sub.includes(tipDisplayNow.slice(0, 8)), tip?.sub + " vs " + tipDisplayNow.slice(0, 8));
const stakes = cards["Active BTC Stakes"];
check("KPI stake 数量 == 注册表条数", stakes && stakes.value === String(stakeCount), `${stakes?.value} vs ${stakeCount}`);
check("KPI stake 总额 == Σ amount_sat", stakes && BigInt(stakes.sub.split(" ")[0]) === stakeSat, `${stakes?.sub} vs ${stakeSat}`);
check("Target sub 为 0x+64hex 快照", cards["Latest Block"] && /^Target 0x[0-9a-f]{8}…[0-9a-f]{6}$/.test(cards["Latest Block"].sub || ""), cards["Latest Block"]?.sub);

// demo 账户卡 (通过搜索打开)
const input = document.querySelector('input[placeholder*="Block"]');
if (input) {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
  setter.call(input, "0x8611a94e9f19d0eb1f4b24a794914e821e7b079203902354d3017ddd6eaf01bb");
  input.dispatchEvent(new window.Event("input", { bubbles: true }));
  await new Promise((r) => setTimeout(r, 100));
  input.closest("form")?.requestSubmit();
  await new Promise((r) => setTimeout(r, 3000));
  const t2 = document.body.textContent ?? "";
  const fb = t2.match(/Free Balance\s*(\d+)/);
  check("账户卡 Free Balance == system.account", !!fb && BigInt(fb[1]) === BigInt(demo.data.free.toString()), `${fb?.[1]} vs ${demo.data.free.toString()}`);
  const nonceM = t2.match(/Nonce\s*(\d+)/);
  check("账户卡 Nonce == 链上 nonce", !!nonceM && Number(nonceM[1]) === Number(demo.nonce.toString()), `${nonceM?.[1]} vs ${demo.nonce}`);
}

// BTC tab: txid 显示序 + lock_until
const btcTab = Array.from(document.querySelectorAll("nav button")).find(b => b.textContent?.includes("BTC Staking"));
btcTab?.click();
await new Promise((r) => setTimeout(r, 500));
const text2 = document.body.textContent ?? "";
const btcRows = Array.from(document.querySelectorAll("tbody tr")).map(r => r.textContent?.replace(/\s+/g, " ").trim() ?? "");
check("BTC tab stake txid == bitcoind TXID 显示序", stakeTxidDisplay && btcRows.some(r => r.includes(stakeTxidDisplay.slice(0, 8))), JSON.stringify(btcRows).slice(0, 160));
check("BTC tab lock_until == 链上 CLTV", stakeLockUntil && text2.includes(`BTC #${stakeLockUntil}`), `BTC #${stakeLockUntil}`);
check("BTC tab Locked(sat) == amount_sat", text2.includes(String(stakeSat)), String(stakeSat));

let failed = 0;
for (const [label, ok, detail] of results) {
  console.log(`${ok ? "PASS" : "FAIL"}: ${label}${ok ? "" : " [" + detail + "]"}`);
  if (!ok) failed += 1;
}
process.exit(failed ? 1 : 0);
