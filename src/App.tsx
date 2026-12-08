import React, { useCallback, useEffect, useRef, useState } from "react";
import { Navbar, type TabKey } from "./components/Navbar";
import { StatCard } from "./components/StatCard";
import { BlockDetailModal } from "./components/BlockDetailModal";
import { fetchIndexerAccount, fetchIndexerDashboard } from "./core/graphql";
import { PolkadotLiveClient } from "./core/polkadotClient";
import type {
  AccountSummary,
  BlockSummary,
  BtcStakeItem,
  ChainOverview,
  ExtrinsicSummary,
} from "./core/types";

const GRAPHQL_URL = String(
  import.meta.env.VITE_GRAPHQL_URL ?? "http://127.0.0.1:3000"
);
// Test/embedding override hook first, then the build-time env, then default.
const RPC_WS_URL = String(
  (globalThis as any).__PQCHAIN_RPC_WS__ ??
    import.meta.env.VITE_RPC_WS_URL ??
    "ws://127.0.0.1:9944"
);

const MAX_LISTED_BLOCKS = 200;
const MAX_LISTED_EXTRINSICS = 200;

function shortHex(v?: string): string {
  if (!v) return "—";
  return v.length > 18 ? `${v.slice(0, 10)}…${v.slice(-6)}` : v;
}

function mergeBlocks(prev: BlockSummary[], incoming: BlockSummary[]): BlockSummary[] {
  const map = new Map(prev.map((b) => [b.hash, b]));
  for (const b of incoming) map.set(b.hash, b);
  return [...map.values()]
    .sort((a, b) => b.height - a.height)
    .slice(0, MAX_LISTED_BLOCKS);
}

function mergeExtrinsics(
  prev: ExtrinsicSummary[],
  incoming: ExtrinsicSummary[]
): ExtrinsicSummary[] {
  const map = new Map(prev.map((e) => [e.id, e]));
  for (const e of incoming) map.set(e.id, e);
  return [...map.values()]
    .sort((a, b) => b.blockHeight - a.blockHeight || a.index - b.index)
    .slice(0, MAX_LISTED_EXTRINSICS);
}

export const App: React.FC = () => {
  const [tab, setTab] = useState<TabKey>("dashboard");
  const [overview, setOverview] = useState<ChainOverview | null>(null);
  const [blocks, setBlocks] = useState<BlockSummary[]>([]);
  const [extrinsics, setExtrinsics] = useState<ExtrinsicSummary[]>([]);
  const [stakes, setStakes] = useState<BtcStakeItem[]>([]);
  const [selectedBlock, setSelectedBlock] = useState<BlockSummary | null>(null);
  const [selectedBlockExtrinsics, setSelectedBlockExtrinsics] = useState<
    ExtrinsicSummary[]
  >([]);
  const [searchedAccount, setSearchedAccount] = useState<AccountSummary | null>(
    null
  );
  const [searchNotice, setSearchNotice] = useState<string | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);

  const liveClientRef = useRef<PolkadotLiveClient | null>(null);

  useEffect(() => {
    let active = true;
    let unsub: (() => void) | undefined;

    async function init() {
      // 1) Production path: SubQuery GraphQL indexer.
      try {
        const res = await fetchIndexerDashboard(GRAPHQL_URL);
        if (!active) return;
        setOverview(res.overview);
        setBlocks(res.blocks);
        setExtrinsics(res.extrinsics);
        setStakes(res.stakes);
        setStatusError(null);
        return;
      } catch {
        // SubQuery not running — fall back to direct node RPC below.
      }

      // 2) Live RPC mode: full chain data straight from the devnet node.
      try {
        const client = new PolkadotLiveClient();
        liveClientRef.current = client;

        const [rawOverview, liveStakes] = await Promise.all([
          client.fetchOverview(RPC_WS_URL),
          client.fetchBtcStakes(RPC_WS_URL).catch(() => [] as BtcStakeItem[]),
        ]);
        if (!active) return;
        const stakeSat = liveStakes.reduce(
          (sum, s) => sum + BigInt(s.amountSat || "0"),
          BigInt(0)
        );
        setOverview({
          ...rawOverview,
          activeBtcStakeCount: liveStakes.length,
          activeBtcStakeSat: stakeSat.toString(),
        });
        setStakes(liveStakes);
        setStatusError(null);

        // Start streaming new heads first so no block is missed while
        // the recent-window backfill runs, then merge with dedup.
        unsub = await client.subscribeBlocks(RPC_WS_URL, (blk, exs) => {
          if (!active) return;
          setBlocks((prev) => mergeBlocks(prev, [blk]));
          setExtrinsics((prev) => mergeExtrinsics(prev, exs));
          setOverview((prev) =>
            prev
              ? {
                  ...prev,
                  latestBlockHeight: Math.max(prev.latestBlockHeight, blk.height),
                }
              : prev
          );
        });

        const recent = await client.fetchRecentBlocks(RPC_WS_URL);
        if (!active) return;
        setBlocks((prev) => mergeBlocks(prev, recent.blocks));
        setExtrinsics((prev) => mergeExtrinsics(prev, recent.extrinsics));
      } catch (err) {
        if (!active) return;
        setStatusError(
          `Unable to reach SubQuery (${GRAPHQL_URL}) or Live RPC (${RPC_WS_URL}): ${String(
            err
          )}`
        );
      }
    }

    init();
    return () => {
      active = false;
      unsub?.();
      liveClientRef.current?.disconnect();
    };
  }, []);

  const lookupAccount = useCallback(
    async (q: string) => {
      if (overview?.source === "indexer") {
        try {
          const acc = await fetchIndexerAccount(GRAPHQL_URL, q);
          if (acc) {
            setSearchedAccount(acc);
            return;
          }
        } catch {
          // Fall through to live RPC lookup.
        }
      }
      const client = liveClientRef.current;
      if (client) {
        try {
          const acc = await client.fetchAccount(RPC_WS_URL, q);
          if (acc) {
            setSearchedAccount(acc);
            return;
          }
        } catch {
          // Not a valid address / not found.
        }
      }
      setSearchNotice(`No account or block matched “${q}”.`);
    },
    [overview?.source]
  );

  const handleSearch = useCallback(
    async (qRaw: string) => {
      const q = qRaw.trim();
      if (!q) return;
      setSearchNotice(null);
      setSearchedAccount(null);

      const showDetail = (detail: {
        block: BlockSummary;
        extrinsics: ExtrinsicSummary[];
      }) => {
        setSelectedBlock(detail.block);
        setSelectedBlockExtrinsics(detail.extrinsics);
      };

      // Numeric query → block height.
      if (/^\d+$/.test(q)) {
        const height = Number(q);
        const local = blocks.find((b) => b.height === height);
        if (local) {
          setSelectedBlock(local);
          return;
        }
        const client = liveClientRef.current;
        if (client) {
          try {
            const detail = await client.fetchBlockDetail(RPC_WS_URL, { height });
            if (detail) {
              showDetail(detail);
              return;
            }
          } catch {
            // Fall through to the notice.
          }
        }
        setSearchNotice(`Block #${height} not found on the chain.`);
        return;
      }

      // 64-byte hex → block hash first, then account hex.
      if (/^0x[0-9a-f]{64}$/i.test(q)) {
        const client = liveClientRef.current;
        if (client) {
          try {
            const detail = await client.fetchBlockDetail(RPC_WS_URL, { hash: q });
            if (detail) {
              showDetail(detail);
              return;
            }
          } catch {
            // Not a known block hash — try account lookup.
          }
        }
        await lookupAccount(q);
        return;
      }

      // Anything else → account lookup (SS58 or hex).
      await lookupAccount(q);
    },
    [blocks, lookupAccount]
  );

  const liveMode = overview?.source === "live-rpc";

  return (
    <div className="min-h-screen bg-obsidian text-slate-100">
      <Navbar
        activeTab={tab}
        onTabChange={setTab}
        onSearch={handleSearch}
        source={overview?.source ?? "disconnected"}
      />

      <main className="mx-auto max-w-7xl space-y-6 px-4 py-6">
        {statusError && (
          <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-4 text-sm text-rose-200">
            {statusError}
          </div>
        )}

        {searchNotice && (
          <div className="rounded-xl border border-slate-500/40 bg-slate-500/10 p-3 text-sm text-slate-300">
            {searchNotice}
          </div>
        )}

        {searchedAccount && (
          <div className="rounded-xl border border-quantum/40 bg-panel p-4">
            <div className="flex items-center justify-between">
              <div className="font-mono text-sm text-quantum">
                Account: {searchedAccount.ss58 ?? searchedAccount.id}
              </div>
              <button
                onClick={() => {
                  setSearchedAccount(null);
                  setSearchNotice(null);
                }}
                className="text-xs text-slate-400 hover:text-white"
              >
                Dismiss
              </button>
            </div>
            <div className="mt-1 break-all font-mono text-[11px] text-slate-500">
              {searchedAccount.id}
            </div>
            <div className="mt-3 grid grid-cols-2 gap-4 text-xs text-slate-300 sm:grid-cols-4">
              <div>
                <div className="text-slate-500">Free Balance</div>
                <div className="font-mono text-sm text-white">
                  {searchedAccount.freeBalance ?? "—"} {overview?.tokenSymbol ?? ""}
                </div>
              </div>
              <div>
                <div className="text-slate-500">Reserved</div>
                <div className="font-mono text-sm text-white">
                  {searchedAccount.reservedBalance ?? "—"}
                </div>
              </div>
              <div>
                <div className="text-slate-500">Nonce</div>
                <div className="font-mono text-sm text-white">
                  {searchedAccount.nonce ?? "—"}
                </div>
              </div>
              {searchedAccount.source === "indexer" ? (
                <>
                  <div>
                    <div className="text-slate-500">Mined / Reward</div>
                    <div className="font-mono text-sm text-white">
                      {searchedAccount.minedBlockCount ?? "—"} /{" "}
                      {searchedAccount.totalReward ?? "0"} MINI
                    </div>
                  </div>
                </>
              ) : (
                <div>
                  <div className="text-slate-500">Consumers</div>
                  <div className="font-mono text-sm text-white">
                    {searchedAccount.consumers ?? "—"}
                  </div>
                </div>
              )}
            </div>
            <div className="mt-2 text-[11px] text-slate-500">
              Source: {searchedAccount.source === "indexer" ? "SubQuery index" : "live RPC"}
            </div>
          </div>
        )}

        {/* Overview KPI Row */}
        <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <StatCard
            label="Latest Block"
            value={overview ? `#${overview.latestBlockHeight}` : "—"}
            sub={
              overview?.latestPowTarget
                ? `Target ${shortHex(overview.latestPowTarget)}`
                : "PQC-PoW (SHA256d + ML-DSA-65)"
            }
          />
          <StatCard
            label="Total Issuance"
            value={
              overview
                ? `${overview.totalIssuance} ${overview.tokenSymbol}`
                : "—"
            }
            sub={
              overview?.source === "indexer"
                ? "PoW rewards issued (indexer aggregate)"
                : "Zero-fee ML-DSA-65 runtime (balances.totalIssuance)"
            }
            accent="emerald"
          />
          <StatCard
            label="BTC Light Client Tip"
            value={
              overview?.latestBtcTipHeight !== undefined
                ? `#${overview.latestBtcTipHeight}`
                : "No headers"
            }
            sub={
              overview?.latestBtcTipHash
                ? shortHex(overview.latestBtcTipHash)
                : "btc-light-client: no tip submitted yet"
            }
            accent="amber"
          />
          <StatCard
            label="Active BTC Stakes"
            value={overview ? String(overview.activeBtcStakeCount) : "—"}
            sub={
              overview
                ? `${overview.activeBtcStakeSat} sat locked (stake-lock-v1)`
                : "—"
            }
            accent="amber"
          />
        </section>

        {(tab === "dashboard" || tab === "blocks") && (
          <section className="rounded-xl border border-border bg-panel">
            <div className="flex items-center justify-between border-b border-border px-5 py-3.5">
              <h2 className="text-sm font-semibold text-white">
                Latest PQC-PoW Blocks
              </h2>
              <span className="text-xs text-slate-400">
                Click any row for PreDigest &amp; ML-DSA-65 Seal
                {liveMode ? ` (recent ${blocks.length} via live RPC)` : ""}
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-border text-xs uppercase text-slate-400">
                  <tr>
                    <th className="px-5 py-3">Height</th>
                    <th className="px-5 py-3">Hash</th>
                    <th className="px-5 py-3">Miner</th>
                    <th className="px-5 py-3">Nonce</th>
                    <th className="px-5 py-3">Extrinsics</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/50 font-mono text-xs">
                  {blocks.map((b) => (
                    <tr
                      key={b.hash}
                      onClick={() => {
                        setSelectedBlock(b);
                        setSelectedBlockExtrinsics(
                          extrinsics.filter((e) => e.blockHeight === b.height)
                        );
                      }}
                      className="cursor-pointer transition hover:bg-obsidian/60"
                    >
                      <td className="px-5 py-3 text-quantum">#{b.height}</td>
                      <td className="px-5 py-3 text-slate-300">
                        {shortHex(b.hash)}
                      </td>
                      <td className="px-5 py-3 text-slate-300">
                        {shortHex(b.authorId)}
                      </td>
                      <td className="px-5 py-3 text-slate-400">
                        {b.powNonce ?? "—"}
                      </td>
                      <td className="px-5 py-3 text-slate-300">
                        {b.extrinsicCount}
                      </td>
                    </tr>
                  ))}
                  {blocks.length === 0 && (
                    <tr>
                      <td
                        colSpan={5}
                        className="px-5 py-8 text-center text-slate-500"
                      >
                        Waiting for blocks…
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {(tab === "dashboard" || tab === "extrinsics") && (
          <section className="rounded-xl border border-border bg-panel">
            <div className="border-b border-border px-5 py-3.5">
              <h2 className="text-sm font-semibold text-white">
                Recent Extrinsics (ML-DSA-65)
              </h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-border text-xs uppercase text-slate-400">
                  <tr>
                    <th className="px-5 py-3">ID</th>
                    <th className="px-5 py-3">Call</th>
                    <th className="px-5 py-3">Signer</th>
                    <th className="px-5 py-3">Size</th>
                    <th className="px-5 py-3">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/50 font-mono text-xs">
                  {extrinsics.map((ex) => (
                    <tr key={ex.id} className="hover:bg-obsidian/60">
                      <td className="px-5 py-3 text-quantum">{ex.id}</td>
                      <td className="px-5 py-3 text-slate-200">
                        {ex.section}.{ex.method}
                      </td>
                      <td className="px-5 py-3 text-slate-300">
                        {shortHex(ex.signer)}
                      </td>
                      <td className="px-5 py-3 text-slate-400">
                        {ex.byteLength} B
                      </td>
                      <td className="px-5 py-3">
                        <span
                          className={`rounded px-2 py-0.5 text-[11px] ${
                            ex.successKnown === false
                              ? "bg-slate-500/15 text-slate-400"
                              : ex.success
                              ? "bg-emerald-500/15 text-emerald-400"
                              : "bg-rose-500/15 text-rose-400"
                          }`}
                        >
                          {ex.successKnown === false
                            ? "Unknown"
                            : ex.success
                            ? "Success"
                            : "Failed"}
                        </span>
                      </td>
                    </tr>
                  ))}
                  {extrinsics.length === 0 && (
                    <tr>
                      <td
                        colSpan={5}
                        className="px-5 py-8 text-center text-slate-500"
                      >
                        {liveMode
                          ? "No extrinsics in the recent block window yet — send a transaction to see it here."
                          : "No indexed extrinsics yet (start SubQuery indexer for full history)."}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {tab === "btc" && (
          <section className="rounded-xl border border-border bg-panel">
            <div className="flex items-center justify-between border-b border-border px-5 py-3.5">
              <h2 className="text-sm font-semibold text-white">
                BTC Staking Registry (`stake-lock-v1` P2WSH)
              </h2>
              <span className="text-xs text-slate-400">
                {liveMode
                  ? "Active locks read from registry storage via live RPC"
                  : "Full history (incl. removed) via SubQuery"}
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-border text-xs uppercase text-slate-400">
                  <tr>
                    <th className="px-5 py-3">Outpoint (txid:vout)</th>
                    <th className="px-5 py-3">Bound Account</th>
                    <th className="px-5 py-3">Locked (sat)</th>
                    <th className="px-5 py-3">Lock Until</th>
                    <th className="px-5 py-3">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/50 font-mono text-xs">
                  {stakes.map((s) => (
                    <tr key={s.id} className="hover:bg-obsidian/60">
                      <td className="px-5 py-3 text-amberpq">
                        {shortHex(s.txid)}:{s.vout}
                      </td>
                      <td className="px-5 py-3 text-slate-300">
                        {shortHex(s.accountId)}
                      </td>
                      <td className="px-5 py-3 text-slate-200">{s.amountSat}</td>
                      <td className="px-5 py-3 text-slate-400">
                        {s.lockUntil !== undefined ? `BTC #${s.lockUntil}` : "—"}
                      </td>
                      <td className="px-5 py-3 text-emerald-400">{s.status}</td>
                    </tr>
                  ))}
                  {stakes.length === 0 && (
                    <tr>
                      <td
                        colSpan={5}
                        className="px-5 py-8 text-center text-slate-500"
                      >
                        No BTC stake-lock-v1 registrations on chain yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        )}
      </main>

      <BlockDetailModal
        block={selectedBlock}
        extrinsics={selectedBlockExtrinsics}
        onClose={() => {
          setSelectedBlock(null);
          setSelectedBlockExtrinsics([]);
        }}
      />
    </div>
  );
};

export default App;
