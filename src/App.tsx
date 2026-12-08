import React, { useEffect, useRef, useState } from "react";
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

const GRAPHQL_URL =
  import.meta.env.VITE_GRAPHQL_URL ?? "http://127.0.0.1:3000";
const RPC_WS_URL = import.meta.env.VITE_RPC_WS_URL ?? "ws://127.0.0.1:9944";

function shortHex(v?: string): string {
  if (!v) return "—";
  return v.length > 18 ? `${v.slice(0, 10)}…${v.slice(-6)}` : v;
}

export const App: React.FC = () => {
  const [tab, setTab] = useState<TabKey>("dashboard");
  const [overview, setOverview] = useState<ChainOverview | null>(null);
  const [blocks, setBlocks] = useState<BlockSummary[]>([]);
  const [extrinsics, setExtrinsics] = useState<ExtrinsicSummary[]>([]);
  const [stakes, setStakes] = useState<BtcStakeItem[]>([]);
  const [selectedBlock, setSelectedBlock] = useState<BlockSummary | null>(null);
  const [searchedAccount, setSearchedAccount] = useState<AccountSummary | null>(
    null
  );
  const [statusError, setStatusError] = useState<string | null>(null);

  const liveClientRef = useRef<PolkadotLiveClient | null>(null);

  useEffect(() => {
    let active = true;
    let unsub: (() => void) | undefined;

    async function init() {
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
        // Fallback to direct @polkadot/api live RPC when SubQuery is not running
      }

      try {
        const client = new PolkadotLiveClient();
        liveClientRef.current = client;
        const liveOverview = await client.fetchOverview(RPC_WS_URL);
        if (!active) return;
        setOverview(liveOverview);
        setStatusError(null);

        unsub = await client.subscribeBlocks(RPC_WS_URL, (blk) => {
          if (!active) return;
          setBlocks((prev) => [blk, ...prev.slice(0, 29)]);
          setOverview((prev) =>
            prev ? { ...prev, latestBlockHeight: blk.height } : prev
          );
        });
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

  const handleSearch = async (q: string) => {
    const asNum = Number(q);
    if (!Number.isNaN(asNum)) {
      const found = blocks.find((b) => b.height === asNum);
      if (found) {
        setSelectedBlock(found);
        return;
      }
    }
    const foundHash = blocks.find((b) => b.hash.toLowerCase() === q.toLowerCase());
    if (foundHash) {
      setSelectedBlock(foundHash);
      return;
    }
    try {
      const acc = await fetchIndexerAccount(GRAPHQL_URL, q);
      if (acc) setSearchedAccount(acc);
    } catch {
      // Ignore if indexer offline
    }
  };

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

        {searchedAccount && (
          <div className="rounded-xl border border-quantum/40 bg-panel p-4">
            <div className="flex items-center justify-between">
              <div className="font-mono text-sm text-quantum">
                Account: {searchedAccount.id}
              </div>
              <button
                onClick={() => setSearchedAccount(null)}
                className="text-xs text-slate-400 hover:text-white"
              >
                Dismiss
              </button>
            </div>
            <div className="mt-2 grid grid-cols-4 gap-4 text-xs text-slate-300">
              <div>Tx Count: {searchedAccount.txCount}</div>
              <div>Mined Blocks: {searchedAccount.minedBlockCount}</div>
              <div>Total Reward: {searchedAccount.totalReward} MINI</div>
              <div>Last Active: #{searchedAccount.lastActiveBlock}</div>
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
            sub="Zero-fee ML-DSA-65 runtime"
            accent="emerald"
          />
          <StatCard
            label="BTC Light Client Tip"
            value={
              overview?.latestBtcTipHeight !== undefined
                ? `#${overview.latestBtcTipHeight}`
                : "—"
            }
            sub={shortHex(overview?.latestBtcTipHash)}
            accent="amber"
          />
          <StatCard
            label="Active BTC Stakes"
            value={overview ? String(overview.activeBtcStakeCount) : "—"}
            sub={
              overview ? `${overview.activeBtcStakeSat} sat locked (stake-lock-v1)` : "—"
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
                Click any row for PreDigest & ML-DSA-65 Seal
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
                      onClick={() => setSelectedBlock(b)}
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
                            ex.success
                              ? "bg-emerald-500/15 text-emerald-400"
                              : "bg-rose-500/15 text-rose-400"
                          }`}
                        >
                          {ex.success ? "Success" : "Failed"}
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
                        No indexed extrinsics yet (start SubQuery indexer for full history).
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
            <div className="border-b border-border px-5 py-3.5">
              <h2 className="text-sm font-semibold text-white">
                BTC Staking Registry (`stake-lock-v1` P2WSH)
              </h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-border text-xs uppercase text-slate-400">
                  <tr>
                    <th className="px-5 py-3">Outpoint (txid:vout)</th>
                    <th className="px-5 py-3">Bound Account</th>
                    <th className="px-5 py-3">Locked (sat)</th>
                    <th className="px-5 py-3">Status</th>
                    <th className="px-5 py-3">Registered</th>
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
                      <td className="px-5 py-3 text-emerald-400">{s.status}</td>
                      <td className="px-5 py-3 text-slate-400">
                        #{s.registeredAtBlock}
                      </td>
                    </tr>
                  ))}
                  {stakes.length === 0 && (
                    <tr>
                      <td
                        colSpan={5}
                        className="px-5 py-8 text-center text-slate-500"
                      >
                        No BTC stake-lock-v1 registrations indexed yet.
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
        onClose={() => setSelectedBlock(null)}
      />
    </div>
  );
};

export default App;
