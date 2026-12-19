"use client";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, newKey } from "@/lib/api";
import type { Plan } from "@/lib/types";
import { money, date } from "@/lib/format";
import { Guard, Page } from "@/components/Guard";
import { ErrorState, Loading, Notice } from "@/components/States";

interface Sub { current: { plan: Plan; currentPeriodEnd: string } | null }

function Plans() {
  const qc = useQueryClient();
  const plans = useQuery({ queryKey: ["plans"], queryFn: () => api<Plan[]>("/plans") });
  const sub = useQuery({ queryKey: ["subscription"], queryFn: () => api<Sub>("/me/subscription") });
  const [selected, setSelected] = useState<Plan | null>(null);
  const [token, setToken] = useState("tok_sandbox_success");
  const [key] = useState(newKey); // one key per checkout attempt: double-clicks/retries cannot double-charge
  const [msg, setMsg] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const checkout = useMutation({
    mutationFn: () => api("/subscriptions/checkout", { method: "POST", idempotencyKey: `${key}-${selected!.code}-${token}`, body: { planCode: selected!.code, paymentToken: token } }),
    onSuccess: () => { setMsg({ kind: "success", text: `${selected!.name} is active. Entitlement created — enjoy watching!` }); setSelected(null); qc.invalidateQueries(); },
    onError: (e) => setMsg({ kind: "error", text: (e as Error).message }),
  });
  if (plans.isLoading || sub.isLoading) return <Loading />;
  if (plans.error) return <ErrorState error={plans.error} />;
  const current = sub.data?.data.current;
  return (
    <>
      <Notice>Sandbox checkout: no real card is collected and no money moves. Choose a test token to simulate success, a decline or a provider outage.</Notice>
      {current && <p className="mt-4 text-sm">Current plan: <strong>{current.plan.name}</strong> — renews {date(current.currentPeriodEnd)}</p>}
      {msg && <div className="mt-4"><Notice kind={msg.kind}>{msg.text}</Notice></div>}
      <div className="mt-6 grid gap-4 md:grid-cols-3">
        {plans.data!.data.map((p) => {
          const isCurrent = current?.plan.code === p.code;
          return (
            <div key={p.id} className={`card flex flex-col p-6 ${selected?.code === p.code ? "border-brand" : ""}`}>
              <p className="text-xl font-bold">{p.name}</p>
              <p className="my-3 text-4xl font-black">{money(p.priceCents, p.currency)}<span className="text-base font-normal text-muted">/month</span></p>
              <ul className="mb-6 space-y-1 text-sm text-zinc-300">
                <li>✓ {p.maxDevices} simultaneous stream{p.maxDevices > 1 ? "s" : ""}</li>
                <li>✓ Up to {p.maxQuality}</li>
                <li>✓ {p.tier === 3 ? "Entire catalogue incl. Premium titles" : p.tier === 2 ? "Standard + Basic titles" : "Basic catalogue"}</li>
              </ul>
              <button className={isCurrent ? "btn-ghost mt-auto" : "btn-primary mt-auto"} disabled={isCurrent} onClick={() => { setSelected(p); setMsg(null); }}>{isCurrent ? "Current plan" : `Choose ${p.name}`}</button>
            </div>
          );
        })}
      </div>
      {selected && (
        <section className="card mt-6 max-w-lg p-6" aria-label="Sandbox checkout">
          <h2 className="text-lg font-bold">Sandbox checkout — {selected.name} ({money(selected.priceCents)})</h2>
          <fieldset className="mt-4 space-y-2 text-sm">
            <legend className="label">Payment simulation</legend>
            {[["tok_sandbox_success", "Approve payment"], ["tok_sandbox_decline", "Card declined"], ["tok_sandbox_error", "Provider outage"]].map(([v, l]) => (
              <label key={v} className="flex items-center gap-2"><input type="radio" name="tok" value={v} checked={token === v} onChange={() => setToken(v)} />{l} <code className="text-xs text-muted">{v}</code></label>
            ))}
          </fieldset>
          <div className="mt-5 flex gap-2"><button className="btn-primary" disabled={checkout.isPending} onClick={() => checkout.mutate()}>{checkout.isPending ? "Processing…" : "Confirm sandbox payment"}</button><button className="btn-ghost" onClick={() => setSelected(null)}>Cancel</button></div>
        </section>
      )}
    </>
  );
}
export default function PlansPage() { return <Guard><Page title="Subscription plans"><Plans /></Page></Guard>; }
