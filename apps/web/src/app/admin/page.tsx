"use client";
import Link from "next/link";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { date, money } from "@/lib/format";
import { Guard, Page } from "@/components/Guard";
import { Bars, Columns } from "@/components/Bars";
import { Badge, ErrorState, Loading, Notice, Pager, Stat, statusTone } from "@/components/States";

interface Analytics { kpis: { users: number; activeSubscriptions: number; expiredSubscriptions: number; mrrCents: number; sandboxRevenueCents: number; playsLast14d: number; openIncidents: number }; playsPerDay: { date: string; plays: number }[]; contentByType: Record<string, number>; subscriptionsByPlan: { plan: string; active: number }[]; topContent: { title: string; popularity: number }[]; jobStatus: Record<string, number>; genres: { name: string; titles: number }[] }
interface System { status: string; components: Record<string, { up: boolean | null; detail: string }>; queueMode: string; integrations: { name: string; adapter: string; mode: string }[] }
const TABS = ["Dashboard", "Users & roles", "Subscriptions", "Audit log", "Notifications", "System health"] as const;
const ROLES = ["VIEWER", "CONTENT_EDITOR", "MEDIA_OPS", "SUBSCRIPTION_SUPPORT", "ADMIN"];

function Dashboard() {
  const a = useQuery({ queryKey: ["analytics"], queryFn: () => api<Analytics>("/admin/analytics") });
  if (a.isLoading) return <Loading />;
  if (a.error) return <ErrorState error={a.error} />;
  const d = a.data!.data;
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7">
        <Stat label="Users" value={d.kpis.users} /><Stat label="Active subs" value={d.kpis.activeSubscriptions} /><Stat label="Expired subs" value={d.kpis.expiredSubscriptions} />
        <Stat label="MRR (sandbox)" value={money(d.kpis.mrrCents)} /><Stat label="Revenue (sandbox)" value={money(d.kpis.sandboxRevenueCents)} /><Stat label="Plays · 14d" value={d.kpis.playsLast14d} />
        <Link href="/admin/incidents"><Stat label="Open incidents" value={d.kpis.openIncidents} hint="manage →" /></Link>
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        <div className="card p-5"><h3 className="mb-3 font-semibold">Plays per day</h3><Columns label="Plays per day, last 14 days" data={d.playsPerDay.map((p) => ({ name: p.date, value: p.plays }))} /></div>
        <div className="card p-5"><h3 className="mb-3 font-semibold">Top titles (popularity)</h3><Bars label="Top titles" data={d.topContent.map((t) => ({ name: t.title, value: t.popularity }))} /></div>
        <div className="card p-5"><h3 className="mb-3 font-semibold">Active subscriptions by plan</h3><Bars label="Subscriptions by plan" data={d.subscriptionsByPlan.map((p) => ({ name: p.plan, value: p.active }))} /></div>
        <div className="card p-5"><h3 className="mb-3 font-semibold">Catalogue</h3><Bars label="Catalogue by genre" data={d.genres.map((g) => ({ name: g.name, value: g.titles }))} />
          <p className="mt-3 text-xs text-muted">{Object.entries(d.contentByType).map(([k, v]) => `${k}: ${v}`).join(" · ")} · Jobs: {Object.entries(d.jobStatus).map(([k, v]) => `${k} ${v}`).join(", ")}</p></div>
      </div>
    </div>
  );
}

function Users() {
  const qc = useQueryClient();
  const [q, setQ] = useState(""); const [page, setPage] = useState(1); const [msg, setMsg] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const users = useQuery({ queryKey: ["admin-users", q, page], queryFn: () => api<{ id: string; email: string; name: string; roleName: string; status: string; createdAt: string; subscriptions: { status: string; plan: { name: string } }[] }[]>(`/admin/users?page=${page}&pageSize=15&q=${encodeURIComponent(q)}`) });
  const roles = useQuery({ queryKey: ["roles"], queryFn: () => api<{ name: string; description: string; users: number }[]>("/admin/roles") });
  const update = useMutation({ mutationFn: ({ id, body }: { id: string; body: Record<string, string> }) => api(`/admin/users/${id}`, { method: "PATCH", body }), onSuccess: () => { setMsg({ kind: "success", text: "User updated; their sessions were revoked so the change applies immediately." }); qc.invalidateQueries({ queryKey: ["admin-users"] }); qc.invalidateQueries({ queryKey: ["roles"] }); }, onError: (e) => setMsg({ kind: "error", text: (e as Error).message }) });
  return (
    <div className="space-y-6">
      <div className="grid gap-3 md:grid-cols-5">{roles.data?.data.map((r) => <div key={r.name} className="card p-4"><p className="text-xs font-semibold">{r.name}</p><p className="text-2xl font-bold">{r.users}</p><p className="text-[11px] text-muted">{r.description}</p></div>)}</div>
      {msg && <Notice kind={msg.kind}>{msg.text}</Notice>}
      <input className="input max-w-sm" placeholder="Search users" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} aria-label="Search users" />
      {users.isLoading ? <Loading /> : (
        <div className="card overflow-x-auto"><table className="w-full"><thead><tr><th className="th">User</th><th className="th">Role</th><th className="th">Status</th><th className="th">Subscription</th><th className="th">Joined</th></tr></thead>
          <tbody>{users.data?.data.map((u) => (
            <tr key={u.id}><td className="td"><p className="font-medium">{u.name}</p><p className="text-xs text-muted">{u.email}</p></td>
              <td className="td"><select className="input w-auto py-1 text-xs" value={u.roleName} aria-label={`Role for ${u.email}`} onChange={(e) => update.mutate({ id: u.id, body: { role: e.target.value } })}>{ROLES.map((r) => <option key={r}>{r}</option>)}</select></td>
              <td className="td"><button className="btn-ghost px-2 py-1 text-xs" onClick={() => update.mutate({ id: u.id, body: { status: u.status === "ACTIVE" ? "SUSPENDED" : "ACTIVE" } })}><Badge tone={statusTone(u.status)}>{u.status}</Badge> toggle</button></td>
              <td className="td text-xs">{u.subscriptions[0] ? <><Badge tone={statusTone(u.subscriptions[0].status)}>{u.subscriptions[0].status}</Badge> {u.subscriptions[0].plan.name}</> : "—"}</td>
              <td className="td text-xs text-muted">{date(u.createdAt)}</td></tr>))}</tbody></table></div>
      )}
      <Pager page={page} totalPages={(users.data?.meta as { totalPages: number })?.totalPages ?? 1} onPage={setPage} />
    </div>
  );
}

function Simple<T extends Record<string, unknown>>({ path, cols }: { path: string; cols: [string, (r: T) => React.ReactNode][] }) {
  const [page, setPage] = useState(1);
  const q = useQuery({ queryKey: [path, page], queryFn: () => api<T[]>(`${path}${path.includes("?") ? "&" : "?"}page=${page}&pageSize=20`) });
  if (q.isLoading) return <Loading />;
  if (q.error) return <ErrorState error={q.error} />;
  return (
    <>
      <div className="card overflow-x-auto"><table className="w-full"><thead><tr>{cols.map(([h]) => <th key={h} className="th">{h}</th>)}</tr></thead>
        <tbody>{q.data!.data.map((r, i) => <tr key={i}>{cols.map(([h, f]) => <td key={h} className="td text-xs">{f(r)}</td>)}</tr>)}</tbody></table></div>
      <Pager page={page} totalPages={(q.data!.meta as { totalPages: number }).totalPages} onPage={setPage} />
    </>
  );
}

function Health() {
  const s = useQuery({ queryKey: ["system"], queryFn: () => api<System>("/admin/system"), refetchInterval: 5000 });
  if (s.isLoading) return <Loading />;
  const d = s.data!.data;
  return (
    <div className="space-y-6">
      <p>Overall: <Badge tone={d.status === "ok" ? "green" : d.status === "degraded" ? "amber" : "red"}>{d.status.toUpperCase()}</Badge> <span className="ml-2 text-sm text-muted">queue: {d.queueMode}</span></p>
      <div className="grid gap-3 md:grid-cols-3 xl:grid-cols-5">{Object.entries(d.components).map(([k, c]) => (
        <div key={k} className="card p-4"><p className="text-sm font-semibold capitalize">{k}</p><p className="my-1">{c.up === null ? <Badge>N/A</Badge> : c.up ? <Badge tone="green">UP</Badge> : <Badge tone="red">DOWN</Badge>}</p><p className="text-xs text-muted">{c.detail}</p></div>))}</div>
      <div className="card overflow-x-auto"><table className="w-full"><thead><tr><th className="th">Integration</th><th className="th">Adapter</th><th className="th">Mode</th></tr></thead>
        <tbody>{d.integrations.map((i) => <tr key={i.name}><td className="td">{i.name}</td><td className="td text-xs">{i.adapter}</td><td className="td"><Badge tone={i.mode === "SANDBOX" ? "amber" : "sky"}>{i.mode}</Badge></td></tr>)}</tbody></table></div>
    </div>
  );
}

function Admin() {
  const [tab, setTab] = useState<(typeof TABS)[number]>("Dashboard");
  return (
    <Page title="Administration" actions={<Link href="/admin/incidents" className="btn-primary">Incident center</Link>}>
      <div className="mb-6 flex flex-wrap gap-2" role="tablist">{TABS.map((t) => <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? "btn-light" : "btn-ghost"} onClick={() => setTab(t)}>{t}</button>)}</div>
      {tab === "Dashboard" && <Dashboard />}
      {tab === "Users & roles" && <Users />}
      {tab === "Subscriptions" && <Simple<{ user: { email: string }; plan: { name: string; priceCents: number }; status: string; currentPeriodEnd: string; createdAt: string }> path="/admin/subscriptions" cols={[["User", (r) => r.user.email], ["Plan", (r) => `${r.plan.name} · ${money(r.plan.priceCents)}`], ["Status", (r) => <Badge tone={statusTone(r.status)}>{r.status}</Badge>], ["Period end", (r) => date(r.currentPeriodEnd)], ["Created", (r) => date(r.createdAt)]]} />}
      {tab === "Audit log" && <Simple<{ createdAt: string; action: string; entityType: string; entityId: string | null; actor: { email: string } | null; requestId: string | null; metadata: string }> path="/admin/audit-logs" cols={[["When", (r) => date(r.createdAt)], ["Actor", (r) => r.actor?.email ?? "system"], ["Action", (r) => <code>{r.action}</code>], ["Entity", (r) => `${r.entityType} ${r.entityId?.slice(-8) ?? ""}`], ["Request", (r) => <code className="text-[10px]">{r.requestId?.slice(0, 8) ?? "—"}</code>], ["Details", (r) => <code className="text-[10px]">{r.metadata !== "{}" ? r.metadata.slice(0, 80) : ""}</code>]]} />}
      {tab === "Notifications" && <><Notice>Sandbox email outbox — messages are stored, never delivered.</Notice><div className="mt-4" /><Simple<{ createdAt: string; to: string; subject: string; provider: string }> path="/admin/notifications" cols={[["When", (r) => date(r.createdAt)], ["To", (r) => r.to], ["Subject", (r) => r.subject], ["Provider", (r) => r.provider]]} /></>}
      {tab === "System health" && <Health />}
    </Page>
  );
}
export default function AdminPage() { return <Guard roles={["ADMIN"]}><Admin /></Guard>; }
