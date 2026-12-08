import React from "react";
import { X, Shield } from "lucide-react";
import type { BlockSummary } from "../core/types";

interface BlockDetailModalProps {
  block: BlockSummary | null;
  onClose: () => void;
}

export const BlockDetailModal: React.FC<BlockDetailModalProps> = ({
  block,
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
      <div className="w-full max-w-2xl rounded-2xl border border-border bg-panel p-6 shadow-2xl">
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
      </div>
    </div>
  );
};
