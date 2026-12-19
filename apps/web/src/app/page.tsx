"use client";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { ContentCard, Plan } from "@/lib/types";
import { Row } from "@/components/ContentCard";
import { money } from "@/lib/format";
import { useAuth } from "@/lib/auth";

export default function Landing() {
  const { user } = useAuth();
  const rows = useQuery({ queryKey: ["rows"], queryFn: () => api<{ featured: ContentCard[]; trending: ContentCard[] }>("/catalog/rows") });
  const plans = useQuery({ queryKey: ["plans"], queryFn: () => api<Plan[]>("/plans") });
  const hero = rows.data?.data.featured[0];
  return (
    <div>
      <section className="relative flex min-h-[70vh] items-center overflow-hidden px-6 sm:px-12">
        {hero?.backdropUrl && <img src={hero.backdropUrl} alt="" className="absolute inset-0 h-full w-full object-cover opacity-40" />}
        <div className="absolute inset-0 bg-gradient-to-t from-ink via-ink/60 to-ink/30" />
        <div className="relative max-w-3xl">
          <h1 className="text-5xl font-black leading-tight tracking-tight sm:text-7xl">Stories that <span className="bg-gradient-to-r from-brand to-brand-2 bg-clip-text text-transparent">move you</span>.</h1>
          <p className="mt-5 max-w-xl text-lg text-zinc-300">Movies, series and documentaries with secure playback across your devices. Pick a plan, press play, continue anywhere.</p>
          <div className="mt-8 flex gap-3">
            <Link href={user ? "/browse" : "/register"} className="btn-primary px-6 py-3 text-base">{user ? "Start watching" : "Get started"}</Link>
            {!user && <Link href="/login" className="btn-ghost px-6 py-3 text-base">I have an account</Link>}
          </div>
          <p className="mt-6 text-xs text-muted">Demo platform — use the synthetic demo accounts listed in the README. No real payments.</p>
        </div>
      </section>
      <div className="mt-4"><Row title="Trending now" items={rows.data?.data.trending ?? []} /></div>
      <section className="mx-auto max-w-5xl px-6 py-12" aria-label="Plans">
        <h2 className="mb-6 text-center text-3xl font-bold">Plans for every screen</h2>
        <div className="grid gap-4 sm:grid-cols-3">
          {plans.data?.data.map((p) => (
            <div key={p.id} className="card p-6 text-center">
              <p className="text-lg font-bold">{p.name}</p>
              <p className="my-2 text-3xl font-black">{money(p.priceCents)}<span className="text-sm font-normal text-muted">/mo</span></p>
              <p className="text-sm text-muted">{p.maxDevices} screen{p.maxDevices > 1 ? "s" : ""} · {p.maxQuality}</p>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
