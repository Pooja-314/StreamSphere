"use client";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { ContentCard, Genre } from "@/lib/types";
import { Guard } from "@/components/Guard";
import { Hero } from "@/components/Hero";
import { Row } from "@/components/ContentCard";
import { ErrorState, Loading } from "@/components/States";

interface Rows { featured: ContentCard[]; trending: ContentCard[]; recentlyAdded: ContentCard[]; byGenre: { genre: Genre; items: ContentCard[] }[] }
interface Cw { percent: number; content: ContentCard }

function Home() {
  const rows = useQuery({ queryKey: ["rows"], queryFn: () => api<Rows>("/catalog/rows") });
  const cw = useQuery({ queryKey: ["continue"], queryFn: () => api<Cw[]>("/me/continue-watching") });
  const recs = useQuery({ queryKey: ["recs"], queryFn: () => api<{ strategy: string; degraded: boolean; items: ContentCard[] }>("/me/recommendations?limit=15") });
  if (rows.isLoading) return <div className="px-8"><Loading label="Loading your home…" /></div>;
  if (rows.error) return <div className="p-8"><ErrorState error={rows.error} onRetry={() => rows.refetch()} /></div>;
  const d = rows.data!.data;
  const progress = Object.fromEntries((cw.data?.data ?? []).map((c) => [c.content.id, c.percent]));
  const recTitle = recs.data?.data.strategy === "personalized" ? "Recommended for you" : recs.data?.data.strategy === "cold-start" ? "Popular picks to get you started" : "Trending picks for you";
  return (
    <div>
      {d.featured[0] && <Hero item={d.featured[0]} />}
      <div className="-mt-10 relative">
        <Row title="Continue watching" items={(cw.data?.data ?? []).map((c) => c.content)} progress={progress} href="/history" />
        <Row title={recTitle} items={recs.data?.data.items ?? []} />
        <Row title="Trending now" items={d.trending} />
        <Row title="Featured" items={d.featured} />
        <Row title="Recently added" items={d.recentlyAdded} />
        {d.byGenre.map((r) => <Row key={r.genre.slug} title={r.genre.name} items={r.items} href={`/genres/${r.genre.slug}`} />)}
      </div>
    </div>
  );
}
export default function BrowsePage() { return <Guard><Home /></Guard>; }
