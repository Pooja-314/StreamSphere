"use client";
import Link from "next/link";
import { use, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { ContentDetail } from "@/lib/types";
import { duration, typeLabel } from "@/lib/format";
import { Guard } from "@/components/Guard";
import { Row } from "@/components/ContentCard";
import { ErrorState, Loading, Notice } from "@/components/States";

function Detail({ slug }: { slug: string }) {
  const qc = useQueryClient();
  const [msg, setMsg] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const q = useQuery({ queryKey: ["title", slug], queryFn: () => api<ContentDetail>(`/catalog/${slug}`) });
  const lists = useQuery({ queryKey: ["playlists"], queryFn: () => api<{ id: string; name: string }[]>("/me/playlists") });
  const toggle = useMutation({
    mutationFn: (on: boolean) => api(`/me/watchlist/${q.data!.data.id}`, { method: on ? "PUT" : "DELETE" }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["title", slug] }); qc.invalidateQueries({ queryKey: ["watchlist"] }); },
  });
  const addTo = useMutation({
    mutationFn: (playlistId: string) => api(`/me/playlists/${playlistId}/items`, { method: "POST", body: { contentId: q.data!.data.id } }),
    onSuccess: () => { setMsg({ kind: "success", text: "Added to playlist" }); qc.invalidateQueries({ queryKey: ["playlists"] }); },
    onError: (e) => setMsg({ kind: "error", text: (e as Error).message }),
  });
  if (q.isLoading) return <div className="px-8"><Loading /></div>;
  if (q.error) return <div className="p-8"><ErrorState error={q.error} /></div>;
  const c = q.data!.data;
  const pct = c.progress && !c.progress.completed ? Math.round((c.progress.positionSec / c.durationSec) * 100) : 0;
  return (
    <div>
      <section className="relative min-h-[60vh] overflow-hidden">
        {c.backdropUrl && <img src={c.backdropUrl} alt="" className="absolute inset-0 h-full w-full object-cover opacity-50" />}
        <div className="absolute inset-0 bg-gradient-to-t from-ink via-ink/70 to-transparent" />
        <div className="relative mx-auto flex max-w-7xl flex-col gap-8 px-4 pb-10 pt-24 sm:flex-row sm:px-8">
          {c.posterUrl && <img src={c.posterUrl} alt={`${c.title} poster`} className="w-48 self-start rounded-xl shadow-2xl ring-1 ring-white/10" />}
          <div className="max-w-2xl">
            <p className="text-xs font-bold uppercase tracking-[0.3em] text-brand-2">{typeLabel[c.type]}</p>
            <h1 className="mt-2 text-4xl font-black sm:text-5xl">{c.title}</h1>
            <p className="mt-3 text-sm text-zinc-300">{c.releaseYear} · {c.maturityRating} · {duration(c.durationSec)} · {c.genres.map((g) => g.name).join(" · ")}</p>
            <p className="mt-4 text-zinc-200">{c.synopsis}</p>
            {pct > 0 && <p className="mt-3 text-sm text-muted">You are {pct}% through this title.</p>}
            <div className="mt-6 flex flex-wrap gap-3">
              {c.playable ? <Link href={`/watch/${c.slug}`} className="btn-light px-6">▶ {pct > 0 ? "Resume" : "Play"}</Link> : <span className="btn-ghost cursor-default">Media processing…</span>}
              <button className="btn-ghost" onClick={() => toggle.mutate(!c.inWatchlist)} disabled={toggle.isPending} aria-pressed={c.inWatchlist}>{c.inWatchlist ? "✓ In My List" : "+ My List"}</button>
              {!!lists.data?.data.length && (
                <select className="input w-auto" defaultValue="" aria-label="Add to playlist" onChange={(e) => { if (e.target.value) addTo.mutate(e.target.value); e.target.value = ""; }}>
                  <option value="" disabled>Add to playlist…</option>
                  {lists.data.data.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
                </select>
              )}
            </div>
            {msg && <div className="mt-4"><Notice kind={msg.kind}>{msg.text}</Notice></div>}
            <dl className="mt-6 grid grid-cols-2 gap-x-6 gap-y-2 text-sm">
              {Object.entries(c.metadata).filter(([k]) => k !== "sampleMediaNotice").map(([k, v]) => (
                <div key={k}><dt className="text-xs uppercase text-muted">{k}</dt><dd>{v}</dd></div>
              ))}
              {c.requiredTier && c.requiredTier > 1 && <div><dt className="text-xs uppercase text-muted">Plan</dt><dd>{c.requiredTier === 3 ? "Premium only" : "Standard or Premium"}</dd></div>}
            </dl>
            {c.metadata.sampleMediaNotice && <p className="mt-4 text-xs text-muted">ℹ {c.metadata.sampleMediaNotice}</p>}
          </div>
        </div>
      </section>
      <Row title="More like this" items={c.related} />
    </div>
  );
}
export default function TitlePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = use(params);
  return <Guard><Detail slug={slug} /></Guard>;
}
