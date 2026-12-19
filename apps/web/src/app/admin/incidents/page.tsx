"use client";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { date } from "@/lib/format";
import { useAuth } from "@/lib/auth";
import { Guard, Page } from "@/components/Guard";
import { Badge, Empty, ErrorState, Loading, Notice, statusTone } from "@/components/States";

const TYPES = [
  ["FAILED_TRANSCODING", "Failed transcoding", "Transcoder fault → jobs dead-letter"],
  ["PLAYBACK_INTERRUPTION", "Playback interruption", "Sessions expire mid-stream"],
  ["ENTITLEMENT_MISMATCH", "Entitlement mismatch", "Billing vs. access drift"],
  ["HIGH_LATENCY", "High CDN/API latency", "Origin p95 above SLO"],
  ["STORAGE_OUTAGE", "Media storage outage", "Storage adapter unreachable"],
] as const;
interface Incident { id: string; type: string; title: string; severity: string; status: string; createdAt: string; resolvedAt: string | null; rootCause: string | null; resolutionNotes: string | null; regressionPass: boolean | null; diagnostics: Record<string, unknown> }
interface Detail extends Incident { events: { id: string; level: string; message: string; data: Record<string, unknown>; createdAt: string }[] }

function IncidentCenter() {
  const qc = useQueryClient();
  const { user } = useAuth();
  const [sel, setSel] = useState<string | null>(null);
  const [notes, setNotes] = useState("");
  const [rootCause, setRootCause] = useState("");
  const [msg, setMsg] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const list = useQuery({ queryKey: ["incidents"], queryFn: () => api<Incident[]>("/incidents?pageSize=50"), refetchInterval: 5000 });
  const detail = useQuery({ queryKey: ["incident", sel], queryFn: () => api<Detail & { rootCauseHypothesis?: string }>(`/incidents/${sel}`), enabled: !!sel, refetchInterval: 4000 });
  const refresh = () => { qc.invalidateQueries({ queryKey: ["incidents"] }); qc.invalidateQueries({ queryKey: ["incident"] }); };
  const onErr = (e: unknown) => setMsg({ kind: "error", text: `${(e as Error).message}${(e as { details?: unknown }).details ? " — " + JSON.stringify((e as { details: unknown }).details) : ""}` });
  const simulate = useMutation({ mutationFn: (type: string) => api<Incident>("/incidents/simulate", { method: "POST", body: { type } }), onSuccess: (r) => { setSel(r.data.id); setMsg({ kind: "success", text: "Fault injected and incident opened. Investigate → recover → resolve." }); refresh(); }, onError: onErr });
  const step = useMutation({
    mutationFn: (action: "investigate" | "recover") => api<{ rootCauseHypothesis?: string; result?: unknown }>(`/incidents/${sel}/${action}`, { method: "POST" }),
    onSuccess: (r, action) => { if (r.data.rootCauseHypothesis) setRootCause(r.data.rootCauseHypothesis); setMsg({ kind: "success", text: action === "investigate" ? "Diagnostics refreshed; root-cause hypothesis captured." : `Recovery executed: ${JSON.stringify(r.data.result)}` }); refresh(); }, onError: onErr,
  });
  const resolve = useMutation({ mutationFn: () => api(`/incidents/${sel}/resolve`, { method: "POST", body: { resolutionNotes: notes, ...(rootCause.length >= 10 ? { rootCause } : {}) } }), onSuccess: () => { setMsg({ kind: "success", text: "Regression check passed — incident resolved." }); setNotes(""); refresh(); }, onError: onErr });
  const d = detail.data?.data;
  const faults = list.data?.meta?.activeFaults as Record<string, unknown> | undefined;
  const activeFaults = faults ? Object.entries(faults).filter(([, v]) => v) : [];
  return (
    <Page title="Incident simulation & management">
      {user?.role === "ADMIN" ? (
        <section className="mb-6" aria-label="Simulate incident">
          <p className="label">Simulate an incident (injects a real fault into this API instance)</p>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">{TYPES.map(([t, l, h]) => (
            <button key={t} className="card p-4 text-left transition hover:border-brand disabled:opacity-50" disabled={simulate.isPending} onClick={() => simulate.mutate(t)}>
              <p className="font-semibold">{l}</p><p className="text-xs text-muted">{h}</p></button>))}</div>
        </section>
      ) : <div className="mb-6"><Notice>Media ops can investigate and recover incidents; only administrators can inject simulated faults.</Notice></div>}
      {activeFaults.length > 0 && <div className="mb-4"><Notice kind="error">Active faults: {activeFaults.map(([k, v]) => `${k}=${v}`).join(", ")}</Notice></div>}
      {msg && <div className="mb-4"><Notice kind={msg.kind}>{msg.text}</Notice></div>}
      <div className="grid gap-6 lg:grid-cols-[360px_1fr]">
        <aside>{list.isLoading ? <Loading /> : list.error ? <ErrorState error={list.error} /> : (
          <ul className="card divide-y divide-line">{list.data!.data.map((i) => (
            <li key={i.id}><button className={`w-full px-4 py-3 text-left hover:bg-white/5 ${sel === i.id ? "bg-white/10" : ""}`} onClick={() => { setSel(i.id); setMsg(null); setRootCause(i.rootCause ?? ""); }}>
              <div className="flex gap-2"><Badge tone={statusTone(i.severity)}>{i.severity}</Badge><Badge tone={statusTone(i.status)}>{i.status}</Badge></div>
              <p className="mt-1 text-sm font-medium">{i.title}</p><p className="text-xs text-muted">{date(i.createdAt)}</p></button></li>))}</ul>
        )}</aside>
        <section className="min-w-0">
          {!sel ? <Empty title="Select or simulate an incident">Each simulation injects a fault, captures diagnostics and structured logs, and must pass an automated regression check before it can be resolved.</Empty> : !d ? <Loading /> : (
            <div className="space-y-4">
              <div className="card p-6">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div><h2 className="text-xl font-bold">{d.title}</h2><p className="text-xs text-muted">{d.type} · opened {date(d.createdAt)}{d.resolvedAt && ` · resolved ${date(d.resolvedAt)}`}</p></div>
                  <div className="flex gap-2"><Badge tone={statusTone(d.severity)}>{d.severity}</Badge><Badge tone={statusTone(d.status)}>{d.status}</Badge>{d.regressionPass !== null && <Badge tone={d.regressionPass ? "green" : "red"}>regression {d.regressionPass ? "passed" : "failed"}</Badge>}</div>
                </div>
                {d.status !== "RESOLVED" && (
                  <div className="mt-4 flex flex-wrap gap-2">
                    <button className="btn-ghost" onClick={() => step.mutate("investigate")} disabled={step.isPending}>1 · Investigate</button>
                    <button className="btn-ghost" onClick={() => step.mutate("recover")} disabled={step.isPending}>2 · Run recovery</button>
                  </div>
                )}
                {d.rootCause && <div className="mt-4"><p className="label">Root cause</p><p className="text-sm">{d.rootCause}</p></div>}
                {d.resolutionNotes && <div className="mt-3"><p className="label">Resolution</p><p className="text-sm">{d.resolutionNotes}</p></div>}
              </div>
              <div className="card p-6"><h3 className="mb-2 font-semibold">Diagnostics</h3><pre className="max-h-72 overflow-auto rounded bg-black/50 p-3 text-xs">{JSON.stringify(d.diagnostics, null, 2)}</pre></div>
              <div className="card p-6"><h3 className="mb-3 font-semibold">Structured log timeline</h3>
                <ol className="space-y-2 border-l border-line pl-4">{d.events.map((e) => (
                  <li key={e.id} className="text-sm"><span className="font-mono text-[11px] text-muted">{new Date(e.createdAt).toLocaleTimeString()}</span> <Badge tone={e.level === "error" ? "red" : e.level === "warn" ? "amber" : "sky"}>{e.level}</Badge> {e.message}
                    {Object.keys(e.data).length > 0 && <pre className="mt-1 overflow-auto rounded bg-black/40 p-2 text-[11px] text-zinc-400">{JSON.stringify(e.data)}</pre>}</li>))}</ol>
              </div>
              {d.status !== "RESOLVED" && (
                <form className="card space-y-3 p-6" onSubmit={(e) => { e.preventDefault(); resolve.mutate(); }}>
                  <h3 className="font-semibold">3 · Resolve (runs regression check)</h3>
                  <div><label className="label" htmlFor="rc">Root cause</label><textarea id="rc" className="input" rows={2} value={rootCause} onChange={(e) => setRootCause(e.target.value)} /></div>
                  <div><label className="label" htmlFor="rn">Resolution notes (min 10 chars)</label><textarea id="rn" className="input" rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} required minLength={10} /></div>
                  <button className="btn-primary" disabled={resolve.isPending || notes.length < 10}>Verify & resolve</button>
                </form>
              )}
            </div>
          )}
        </section>
      </div>
    </Page>
  );
}
export default function IncidentsPage() { return <Guard roles={["MEDIA_OPS"]}><IncidentCenter /></Guard>; }
