import type { ReactNode } from "react";

export function Loading({ label = "Loading…" }: { label?: string }) {
  return (
    <div role="status" aria-live="polite" className="flex items-center gap-3 py-10 text-muted">
      <span className="h-5 w-5 animate-spin rounded-full border-2 border-white/20 border-t-brand" aria-hidden />
      {label}
    </div>
  );
}
export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="card flex flex-col items-center gap-2 px-6 py-12 text-center">
      <p className="text-lg font-semibold">{title}</p>
      {children && <div className="text-sm text-muted">{children}</div>}
    </div>
  );
}
export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const e = error as { message?: string; code?: string };
  return (
    <div role="alert" className="card border-red-900/60 bg-red-950/30 px-6 py-5">
      <p className="font-semibold text-red-300">{e?.message ?? "Something went wrong"}</p>
      {e?.code && <p className="mt-1 font-mono text-xs text-red-400/80">{e.code}</p>}
      {onRetry && <button className="btn-ghost mt-3" onClick={onRetry}>Try again</button>}
    </div>
  );
}
export function Notice({ kind = "info", children }: { kind?: "info" | "success" | "error"; children: ReactNode }) {
  const cls = { info: "border-sky-900 bg-sky-950/40 text-sky-200", success: "border-emerald-900 bg-emerald-950/40 text-emerald-200", error: "border-red-900 bg-red-950/40 text-red-200" }[kind];
  return <div role={kind === "error" ? "alert" : "status"} className={`rounded-md border px-4 py-3 text-sm ${cls}`}>{children}</div>;
}
export function Badge({ children, tone = "zinc" }: { children: ReactNode; tone?: "zinc" | "green" | "red" | "amber" | "sky" | "violet" }) {
  const t = { zinc: "bg-zinc-800 text-zinc-200", green: "bg-emerald-900/60 text-emerald-200", red: "bg-red-900/60 text-red-200", amber: "bg-amber-900/60 text-amber-200", sky: "bg-sky-900/60 text-sky-200", violet: "bg-violet-900/60 text-violet-200" }[tone];
  return <span className={`inline-flex items-center rounded px-2 py-0.5 text-xs font-semibold ${t}`}>{children}</span>;
}
export const statusTone = (s: string): "green" | "red" | "amber" | "sky" | "zinc" | "violet" =>
  (({ ACTIVE: "green", READY: "green", SUCCEEDED: "green", PUBLISHED: "green", RESOLVED: "green", EXPIRED: "red", FAILED: "red", DEAD: "red", REVOKED: "red", CANCELED: "amber", SEV1: "red", SEV2: "amber", SEV3: "sky", SEV4: "zinc",
     DRAFT: "amber", RUNNING: "sky", QUEUED: "violet", PROCESSING: "sky", OPEN: "red", INVESTIGATING: "amber", MITIGATED: "sky", SUSPENDED: "red" }) as Record<string, "green" | "red" | "amber" | "sky" | "zinc" | "violet">)[s] ?? "zinc";
export function Stat({ label, value, hint }: { label: string; value: ReactNode; hint?: string }) {
  return (
    <div className="card p-4">
      <p className="text-xs uppercase tracking-wide text-muted">{label}</p>
      <p className="mt-1 text-2xl font-bold">{value}</p>
      {hint && <p className="mt-1 text-xs text-muted">{hint}</p>}
    </div>
  );
}
export function Pager({ page, totalPages, onPage }: { page: number; totalPages: number; onPage(p: number): void }) {
  if (totalPages <= 1) return null;
  return (
    <nav aria-label="Pagination" className="mt-6 flex items-center justify-center gap-3 text-sm">
      <button className="btn-ghost" disabled={page <= 1} onClick={() => onPage(page - 1)}>Previous</button>
      <span className="text-muted">Page {page} of {totalPages}</span>
      <button className="btn-ghost" disabled={page >= totalPages} onClick={() => onPage(page + 1)}>Next</button>
    </nav>
  );
}
