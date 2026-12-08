import React from "react";
import { X, Shield } from "lucide-react";
import type { BlockSummary, ExtrinsicSummary } from "../core/types";

interface BlockDetailModalProps {
  block: BlockSummary | null;
  /** Extrinsics belonging to this block (available in live RPC mode). */
  extrinsics?: ExtrinsicSummary[];
  onClose: () => void;
}

export const BlockDetailModal: React.FC<BlockDetailModalProps> = ({
  block,
  extrinsics,
  onClose,
}) => {
  if (!block) return null;

  const rows: [string, string][] = [
    ["Block Height", `#${block.height}`],
    ["Block Hash", block.hash],
    ["Parent Hash", block.parentHash],
    ["Extrinsics", String(block.extrinsicCount)],
    ["Miner (PreDigest.author_id)", block.authorId ?? "—"],
    ["Declared BTC Lock", block.declaredLock ?? "None"],
    ["PoW Nonce", block.powNonce ?? "—"],
    ["ML-DSA-65 Seal Pubkey Prefix", block.sealPubkeyPrefix ?? "—"],
    ["Block Reward", block.rewardAmount ? `${block.rewardAmount} MINI` : "—"],
  ];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
      <div className="max-h-[85vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-border bg-panel p-6 shadow-2xl">
        <div className="mb-4 flex items-center justify-between border-b border-border pb-3">
          <div className="flex items-center gap-2">
            <Shield className="h-5 w-5 text-quantum" />
            <h2 className="text-lg font-semibold text-white">
              Block #{block.height} — PQC-PoW Details
            </h2>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1 text-slate-400 hover:bg-obsidian hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <dl className="divide-y divide-border/60 text-sm">
          {rows.map(([k, v]) => (
            <div key={k} className="grid grid-cols-3 gap-3 py-2.5">
              <dt className="text-slate-400">{k}</dt>
              <dd className="col-span-2 break-all font-mono text-xs text-slate-100">
                {v}
              </dd>
            </div>
          ))}
        </dl>

        {extrinsics && extrinsics.length > 0 && (
          <div className="mt-5">
            <div className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-400">
              Extrinsics in this block
            </div>
            <div className="divide-y divide-border/60 rounded-lg border border-border/60">
              {extrinsics.map((ex) => (
                <div
                  key={ex.id}
                  className="flex items-center justify-between gap-3 px-3 py-2 font-mono text-xs"
                >
                  <span className="text-quantum">#{ex.index}</span>
                  <span className="text-slate-200">
                    {ex.section}.{ex.method}
                  </span>
                  <span className="truncate text-slate-500">
                    {ex.signer
                      ? `${ex.signer.slice(0, 10)}…${ex.signer.slice(-6)}`
                      : "unsigned"}
                  </span>
                  <span
                    className={
                      ex.successKnown === false
                        ? "text-slate-400"
                        : ex.success
                        ? "text-emerald-400"
                        : "text-rose-400"
                    }
                  >
                    {ex.successKnown === false
                      ? "Unknown"
                      : ex.success
                      ? "Success"
                      : "Failed"}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
