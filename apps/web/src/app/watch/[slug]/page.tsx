"use client";
import Link from "next/link";
import { use } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { ContentDetail } from "@/lib/types";
import { Guard } from "@/components/Guard";
import { Player } from "@/components/Player";
import { ErrorState, Loading } from "@/components/States";

function Watch({ slug }: { slug: string }) {
  const q = useQuery({ queryKey: ["title", slug], queryFn: () => api<ContentDetail>(`/catalog/${slug}`) });
  if (q.isLoading) return <Loading />;
  if (q.error) return <ErrorState error={q.error} />;
  const c = q.data!.data;
  return (
    <>
      <div className="mb-4 flex items-center justify-between">
        <h1 className="text-xl font-bold">{c.title}</h1>
        <Link href={`/title/${slug}`} className="text-sm text-muted hover:text-white">← Back to details</Link>
      </div>
      <Player contentId={c.id} title={c.title} />
      <p className="mt-3 text-xs text-muted">Sample stream: playback uses a public open-movie clip through a sandbox signed-URL origin, not a production CDN.</p>
    </>
  );
}
export default function WatchPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = use(params);
  return <Guard><div className="mx-auto max-w-6xl px-4 py-6 sm:px-8"><Watch slug={slug} /></div></Guard>;
}
