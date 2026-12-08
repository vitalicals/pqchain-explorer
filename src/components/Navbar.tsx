import React, { useState } from "react";
import { Activity, Blocks, Cpu, Layers, Search, ShieldCheck } from "lucide-react";

export type TabKey = "dashboard" | "blocks" | "extrinsics" | "btc";

interface NavbarProps {
  activeTab: TabKey;
  onTabChange: (tab: TabKey) => void;
  onSearch: (query: string) => void;
  source: "indexer" | "live-rpc" | "disconnected";
}

export const Navbar: React.FC<NavbarProps> = ({
  activeTab,
  onTabChange,
  onSearch,
  source,
}) => {
  const [query, setQuery] = useState("");

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (query.trim()) onSearch(query.trim());
  };

  const navItems: { key: TabKey; label: string; icon: React.ReactNode }[] = [
    { key: "dashboard", label: "Overview", icon: <Activity className="h-4 w-4" /> },
    { key: "blocks", label: "Blocks", icon: <Blocks className="h-4 w-4" /> },
    { key: "extrinsics", label: "Extrinsics", icon: <Layers className="h-4 w-4" /> },
    { key: "btc", label: "BTC Staking", icon: <ShieldCheck className="h-4 w-4" /> },
  ];

  return (
    <header className="sticky top-0 z-30 border-b border-border bg-obsidian/90 backdrop-blur">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 py-3">
        <div className="flex items-center gap-6">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-quantum/15 ring-1 ring-quantum/40">
              <Cpu className="h-5 w-5 text-quantum" />
            </div>
            <div>
              <div className="text-sm font-semibold tracking-wide text-white">
                PQ CHAIN
              </div>
              <div className="text-[11px] text-slate-400">
                ML-DSA-65 · PQC-PoW Explorer
              </div>
            </div>
          </div>

          <nav className="flex items-center gap-1">
            {navItems.map((item) => (
              <button
                key={item.key}
                onClick={() => onTabChange(item.key)}
                className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm transition ${
                  activeTab === item.key
                    ? "bg-quantum/15 font-medium text-quantum"
                    : "text-slate-400 hover:bg-panel hover:text-slate-200"
                }`}
              >
                {item.icon}
                {item.label}
              </button>
            ))}
          </nav>
        </div>

        <div className="flex items-center gap-3">
          <form onSubmit={handleSubmit} className="relative">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-500" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Block # / Hash / SS58 / 0x..."
              className="w-64 rounded-lg border border-border bg-panel py-1.5 pl-9 pr-3 text-sm text-slate-100 placeholder-slate-500 focus:border-quantum focus:outline-none"
            />
          </form>

          <span
            className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ring-1 ${
              source === "indexer"
                ? "bg-emerald-500/10 text-emerald-400 ring-emerald-500/30"
                : source === "live-rpc"
                ? "bg-quantum/10 text-quantum ring-quantum/30"
                : "bg-rose-500/10 text-rose-400 ring-rose-500/30"
            }`}
          >
            <span className="h-1.5 w-1.5 rounded-full bg-current" />
            {source === "indexer"
              ? "SubQuery"
              : source === "live-rpc"
              ? "Live RPC"
              : "Offline"}
          </span>
        </div>
      </div>
    </header>
  );
};
