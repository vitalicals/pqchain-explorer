import React from "react";

interface StatCardProps {
  label: string;
  value: string;
  sub?: string;
  accent?: "quantum" | "amber" | "emerald";
}

export const StatCard: React.FC<StatCardProps> = ({
  label,
  value,
  sub,
  accent = "quantum",
}) => {
  const accentRing =
    accent === "amber"
      ? "border-amberpq/30"
      : accent === "emerald"
      ? "border-emerald-500/30"
      : "border-border";

  return (
    <div className={`rounded-xl border ${accentRing} bg-panel p-4 shadow-sm`}>
      <div className="text-xs font-medium uppercase tracking-wider text-slate-400">
        {label}
      </div>
      <div className="mt-1.5 font-mono text-2xl font-semibold text-white">
        {value}
      </div>
      {sub && (
        <div className="mt-1 truncate font-mono text-xs text-slate-400">
          {sub}
        </div>
      )}
    </div>
  );
};
