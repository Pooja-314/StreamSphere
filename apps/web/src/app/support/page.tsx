"use client";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { ContentCard } from "@/lib/types";
import { date, money } from "@/lib/format";
import { Guard, Page } from "@/components/Guard";
import { Badge, Empty, ErrorState, Loading, Notice, statusTone } from "@/components/States";

interface U { id: string; email: string; name: string; status: string; subscriptions: { status: string; currentPeriodEnd: string; plan: { name: string } }[] }
interface Detail {
  user: { id: string; email: string; name: string; status: string; createdAt: string };
  access: { allowed: boolean; checks: { check: string; pass: boolean; detail: string }[]; subscriptions: { id: string; status: string; currentPeriodStart: string; currentPeriodEnd: string; plan: { name: string } }[]; entitlements: { id: string; tier: number; maxDevices: number; validUntil: string; revokedAt: string | null }[] };
  payments: { id: string; amountCents: number; status: string; createdAt: string; providerRef: string }[];
  recentSessions: { id: string; status: string; startedAt: string; endReason: string | null; device: { name: string }; content: { title: string } }[];
}

function Support() {
  const qc = useQueryClient();
  const [q, setQ] = useState("");
  const [term, setTerm] = useState("");
  const [sel, setSel] = useState<string | null>(null);
  const [contentId, setContentId] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const users = useQuery({ queryKey: ["support-users", term], queryFn: () => api<U[]>(`/support/users?pageSize=30&q=${encodeURIComponent(term)}`) });
  const titles = useQuery({ queryKey: ["support-titles"], queryFn: () => api<ContentCard[]>("/catalog?pageSize=100&sort=title") });
  const detail = useQuery({ queryKey: ["support-user", sel, contentId], queryFn: () => api<Detail>(`/support/users/${sel}${contentId ? `?contentId=${contentId}` : ""}`), enabled: !!sel });
  const reconcile = useMutation({ mutationFn: () => api<Record<string, number>>(`/support/users/${sel}/reconcile`, { method: "POST" }), onSuccess: (r) => { setMsg(`Reconciled: ${JSON.stringify(r.data)}`); qc.invalidateQueries({ queryKey: ["support-user"] }); } });
  const revoke = useMutation({ mutationFn: (id: string) => api(`/playback/sessions/${id}/revoke`, { method: "POST" }), onSuccess: () => qc.invalidateQueries({ queryKey: ["support-user"] }) });
  const d = detail.data?.data;
  return (
    <Page title="Subscription support">
      <div className="grid gap-6 lg:grid-cols-[340px_1fr]">
        <aside>
          <form className="mb-3 flex gap-2" onSubmit={(e) => { e.preventDefault(); setTerm(q); }} role="search">
            <input className="input" placeholder="Email or name" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Find subscriber" />
            <button className="btn-primary">Find</button>
          </form>
          {users.isLoading ? <Loading /> : users.error ? <ErrorState error={users.error} /> : (
            <ul className="card divide-y divide-line">{users.data!.data.map((u) => (
              <li key={u.id}><button className={`w-full px-4 py-3 text-left hover:bg-white/5 ${sel === u.id ? "bg-white/10" : ""}`} onClick={() => { setSel(u.id); setMsg(null); }}>
                <p className="text-sm font-medium">{u.name}</p><p className="text-xs text-muted">{u.email}</p>
                {u.subscriptions[0] ? <p className="mt-1 text-xs"><Badge tone={statusTone(u.subscriptions[0].status)}>{u.subscriptions[0].status}</Badge> {u.subscriptions[0].plan.name}</p> : <p className="mt-1 text-xs text-muted">no subscription</p>}
              </button></li>))}</ul>
          )}
        </aside>
        <section className="min-w-0">
          {!sel ? <Empty title="Select a subscriber">Search by email, then inspect subscription status, entitlements and playback access.</Empty> : detail.isLoading ? <Loading /> : detail.error ? <ErrorState error={detail.error} /> : d && (
            <div className="space-y-6">
              {msg && <Notice kind="success">{msg}</Notice>}
              <div className="card p-6">
                <div className="flex flex-wrap items-center justify-between gap-2"><div><h2 className="text-xl font-bold">{d.user.name}</h2><p className="text-sm text-muted">{d.user.email} · joined {date(d.user.createdAt)}</p></div>
                  <button className="btn-ghost" onClick={() => reconcile.mutate()}>Reconcile entitlements</button></div>
                <h3 className="mb-2 mt-6 font-semibold">Playback access troubleshooting</h3>
                <div className="mb-3"><label className="label" htmlFor="ct">Check a specific title</label>
                  <select id="ct" className="input max-w-sm" value={contentId} onChange={(e) => setContentId(e.target.value)}><option value="">— general access —</option>{titles.data?.data.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}</select></div>
                <p className="mb-2 text-sm">Verdict: {d.access.allowed ? <Badge tone="green">PLAYBACK ALLOWED</Badge> : <Badge tone="red">PLAYBACK DENIED</Badge>}</p>
                <ul className="space-y-1 text-sm">{d.access.checks.map((c) => <li key={c.check} className="flex gap-2"><span aria-hidden>{c.pass ? "✅" : "❌"}</span><span className="font-medium">{c.check}</span><span className="text-muted">— {c.detail}</span></li>)}</ul>
              </div>
              <div className="grid gap-6 md:grid-cols-2">
                <div className="card p-6"><h3 className="mb-3 font-semibold">Subscription history</h3>
                  <ul className="space-y-2 text-sm">{d.access.subscriptions.map((s) => <li key={s.id} className="flex justify-between gap-2"><span>{s.plan.name}<br /><span className="text-xs text-muted">{date(s.currentPeriodStart)} → {date(s.currentPeriodEnd)}</span></span><Badge tone={statusTone(s.status)}>{s.status}</Badge></li>)}</ul>
                  <h3 className="mb-2 mt-5 font-semibold">Entitlements</h3>
                  <ul className="space-y-1 text-xs">{d.access.entitlements.map((e) => <li key={e.id}>tier {e.tier} · {e.maxDevices} devices · until {date(e.validUntil)} {e.revokedAt ? <Badge tone="red">revoked</Badge> : <Badge tone="green">live</Badge>}</li>)}</ul>
                </div>
                <div className="card p-6"><h3 className="mb-3 font-semibold">Sandbox payments</h3>
                  <ul className="space-y-1 text-xs">{d.payments.map((p) => <li key={p.id}>{date(p.createdAt)} · {money(p.amountCents)} · <Badge tone={p.status === "SUCCEEDED" ? "green" : "red"}>{p.status}</Badge></li>)}</ul>
                  <h3 className="mb-2 mt-5 font-semibold">Recent playback sessions</h3>
                  <ul className="space-y-1 text-xs">{d.recentSessions.map((s) => <li key={s.id} className="flex items-center justify-between gap-2"><span>{s.content.title} · {s.device.name} · {date(s.startedAt)} {s.endReason && <span className="text-muted">({s.endReason})</span>}</span>
                    {s.status === "ACTIVE" ? <button className="btn-ghost px-2 py-1" onClick={() => revoke.mutate(s.id)}>Revoke</button> : <Badge tone={statusTone(s.status)}>{s.status}</Badge>}</li>)}</ul>
                </div>
              </div>
            </div>
          )}
        </section>
      </div>
    </Page>
  );
}
export default function SupportPage() { return <Guard roles={["SUBSCRIPTION_SUPPORT"]}><Support /></Guard>; }
