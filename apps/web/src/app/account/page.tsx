"use client";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import Link from "next/link";
import { api } from "@/lib/api";
import type { Plan } from "@/lib/types";
import { date, money } from "@/lib/format";
import { useAuth } from "@/lib/auth";
import { Guard, Page } from "@/components/Guard";
import { Badge, Loading, Notice, statusTone } from "@/components/States";

interface Me { name: string; email: string; role: string; createdAt: string; profiles: { displayName: string; maturityRating: string; language: string }[] }
interface SubInfo { current: { plan: Plan; currentPeriodEnd: string } | null; entitlement: { tier: number; maxDevices: number; validUntil: string } | null; history: { id: string; status: string; plan: Plan; currentPeriodStart: string; currentPeriodEnd: string }[]; payments: { id: string; amountCents: number; status: string; providerRef: string; createdAt: string }[] }
interface S { id: string; status: string; startedAt: string; endReason: string | null; device: { name: string }; content: { title: string } }

const profileSchema = z.object({ name: z.string().trim().min(1).max(80), maturityRating: z.enum(["G", "PG", "PG-13", "R", "TV-MA"]), language: z.string().min(2).max(8) });
const pwSchema = z.object({ currentPassword: z.string().min(1, "Required"), newPassword: z.string().min(8, "At least 8 characters").regex(/\d/, "Include a digit").regex(/[A-Za-z]/, "Include a letter") });

function Account() {
  const qc = useQueryClient();
  const { logout } = useAuth();
  const [msg, setMsg] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const me = useQuery({ queryKey: ["me"], queryFn: () => api<Me>("/auth/me") });
  const sub = useQuery({ queryKey: ["subscription"], queryFn: () => api<SubInfo>("/me/subscription") });
  const sessions = useQuery({ queryKey: ["sessions"], queryFn: () => api<S[]>("/playback/sessions") });
  const profile = useForm<z.infer<typeof profileSchema>>({ resolver: zodResolver(profileSchema), values: me.data ? { name: me.data.data.name, maturityRating: (me.data.data.profiles[0]?.maturityRating ?? "PG-13") as "PG-13", language: me.data.data.profiles[0]?.language ?? "en" } : undefined });
  const pw = useForm<z.infer<typeof pwSchema>>({ resolver: zodResolver(pwSchema) });
  const done = (text: string) => ({ onSuccess: () => { setMsg({ kind: "success", text }); qc.invalidateQueries(); }, onError: (e: Error) => setMsg({ kind: "error", text: e.message }) });
  const saveProfile = useMutation({ mutationFn: (v: z.infer<typeof profileSchema>) => api("/auth/me", { method: "PATCH", body: v }), ...done("Profile saved") });
  const changePw = useMutation({ mutationFn: (v: z.infer<typeof pwSchema>) => api("/auth/change-password", { method: "POST", body: v }), ...done("Password changed. Other sessions were signed out.") });
  const revoke = useMutation({ mutationFn: (id: string) => api(`/playback/sessions/${id}/revoke`, { method: "POST" }), ...done("Session revoked") });
  const cancel = useMutation({ mutationFn: () => api("/subscriptions/cancel", { method: "POST" }), ...done("Subscription canceled; access ended immediately") });
  const logoutAll = useMutation({ mutationFn: () => api("/auth/logout-all", { method: "POST" }), onSuccess: () => logout() });
  if (me.isLoading) return <Loading />;
  const s = sub.data?.data;
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      {msg && <div className="lg:col-span-2"><Notice kind={msg.kind}>{msg.text}</Notice></div>}
      <section className="card p-6" aria-labelledby="p-h">
        <h2 id="p-h" className="mb-4 text-lg font-bold">Profile</h2>
        <form className="space-y-3" onSubmit={profile.handleSubmit((v) => saveProfile.mutate(v))}>
          <div><label className="label" htmlFor="name">Display name</label><input id="name" className="input" {...profile.register("name")} /></div>
          <div className="grid grid-cols-2 gap-3">
            <div><label className="label" htmlFor="mr">Maturity limit</label><select id="mr" className="input" {...profile.register("maturityRating")}>{["G", "PG", "PG-13", "R", "TV-MA"].map((r) => <option key={r}>{r}</option>)}</select></div>
            <div><label className="label" htmlFor="lang">Language</label><select id="lang" className="input" {...profile.register("language")}><option value="en">English</option><option value="hi">Hindi</option><option value="es">Spanish</option></select></div>
          </div>
          <p className="text-xs text-muted">{me.data?.data.email} · member since {date(me.data?.data.createdAt)}</p>
          <button className="btn-primary" disabled={saveProfile.isPending}>Save profile</button>
        </form>
      </section>
      <section className="card p-6" aria-labelledby="s-h">
        <h2 id="s-h" className="mb-4 text-lg font-bold">Subscription</h2>
        {s?.current ? (
          <div className="space-y-2 text-sm">
            <p><Badge tone="green">ACTIVE</Badge> <strong className="ml-2">{s.current.plan.name}</strong> · {money(s.current.plan.priceCents)}/month</p>
            <p className="text-muted">Entitlement: tier {s.entitlement?.tier}, {s.entitlement?.maxDevices} device(s), valid until {date(s.entitlement?.validUntil)}</p>
            <div className="flex gap-2 pt-2"><Link href="/plans" className="btn-ghost">Change plan</Link><button className="btn-ghost" onClick={() => confirm("Cancel now? Access ends immediately.") && cancel.mutate()}>Cancel subscription</button></div>
          </div>
        ) : <div className="text-sm"><p className="mb-3 text-muted">No active subscription.</p><Link href="/plans" className="btn-primary">Choose a plan</Link></div>}
        <h3 className="mb-2 mt-6 text-sm font-semibold">History</h3>
        <ul className="space-y-1 text-sm">{s?.history.map((h) => <li key={h.id} className="flex justify-between"><span>{h.plan.name} · {date(h.currentPeriodStart)}</span><Badge tone={statusTone(h.status)}>{h.status}</Badge></li>)}</ul>
        <h3 className="mb-2 mt-6 text-sm font-semibold">Sandbox payments</h3>
        <ul className="space-y-1 text-xs text-muted">{s?.payments.map((p) => <li key={p.id}>{date(p.createdAt)} · {money(p.amountCents)} · {p.status} · <code>{p.providerRef}</code></li>)}</ul>
      </section>
      <section id="devices" className="card p-6 lg:col-span-2" aria-labelledby="d-h">
        <div className="mb-4 flex items-center justify-between"><h2 id="d-h" className="text-lg font-bold">Devices & playback sessions</h2><button className="btn-ghost" onClick={() => logoutAll.mutate()}>Sign out everywhere</button></div>
        <div className="overflow-x-auto"><table className="w-full"><thead><tr><th className="th">Device</th><th className="th">Title</th><th className="th">Started</th><th className="th">Status</th><th className="th"><span className="sr-only">Action</span></th></tr></thead>
          <tbody>{sessions.data?.data.slice(0, 15).map((x) => (
            <tr key={x.id}><td className="td">{x.device.name}</td><td className="td">{x.content.title}</td><td className="td text-muted">{date(x.startedAt)}</td>
              <td className="td"><Badge tone={statusTone(x.status)}>{x.status}</Badge>{x.endReason && <span className="ml-2 text-xs text-muted">{x.endReason}</span>}</td>
              <td className="td text-right">{x.status === "ACTIVE" && <button className="btn-ghost" onClick={() => revoke.mutate(x.id)}>Stop stream</button>}</td></tr>))}</tbody></table></div>
      </section>
      <section className="card p-6" aria-labelledby="pw-h">
        <h2 id="pw-h" className="mb-4 text-lg font-bold">Change password</h2>
        <form className="space-y-3" onSubmit={pw.handleSubmit((v) => changePw.mutate(v))} noValidate>
          <div><label className="label" htmlFor="cp">Current password</label><input id="cp" type="password" className="input" autoComplete="current-password" {...pw.register("currentPassword")} /></div>
          <div><label className="label" htmlFor="np">New password</label><input id="np" type="password" className="input" autoComplete="new-password" {...pw.register("newPassword")} />
            {pw.formState.errors.newPassword && <p className="mt-1 text-xs text-red-400">{pw.formState.errors.newPassword.message}</p>}</div>
          <button className="btn-primary" disabled={changePw.isPending}>Update password</button>
        </form>
      </section>
    </div>
  );
}
export default function AccountPage() { return <Guard><Page title="Account settings"><Account /></Page></Guard>; }
