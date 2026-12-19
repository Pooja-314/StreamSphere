"use client";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { ContentCard } from "@/lib/types";
import { Guard, Page } from "@/components/Guard";
import { Grid } from "@/components/ContentCard";
import { Empty, ErrorState, Loading } from "@/components/States";

export default function MyListPage() {
  const q = useQuery({ queryKey: ["watchlist"], queryFn: () => api<{ content: ContentCard }[]>("/me/watchlist") });
  return (
    <Guard><Page title="My Watchlist" actions={<div className="flex gap-2"><Link href="/playlists" className="btn-ghost">Playlists</Link><Link href="/history" className="btn-ghost">History</Link></div>}>
      {q.isLoading ? <Loading /> : q.error ? <ErrorState error={q.error} /> : !q.data!.data.length ? <Empty title="Your list is empty">Use “+ My List” on any title to save it here.</Empty> : <Grid items={q.data!.data.map((i) => i.content)} />}
    </Page></Guard>
  );
}
