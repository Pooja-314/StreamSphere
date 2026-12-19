"use client";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { Genre } from "@/lib/types";
import { Guard, Page } from "@/components/Guard";
import { ErrorState, Loading } from "@/components/States";

export default function GenresPage() {
  const q = useQuery({ queryKey: ["genres"], queryFn: () => api<Genre[]>("/genres") });
  return (
    <Guard><Page title="Genres">
      {q.isLoading ? <Loading /> : q.error ? <ErrorState error={q.error} /> : (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
          {q.data!.data.map((g, i) => (
            <Link key={g.slug} href={`/genres/${g.slug}`} className="card relative overflow-hidden p-6 transition hover:-translate-y-0.5 hover:border-brand"
              style={{ background: `linear-gradient(135deg, hsl(${(i * 37) % 360} 60% 22%), #15151d)` }}>
              <p className="text-xl font-bold">{g.name}</p><p className="text-sm text-zinc-300">{g.count} titles</p>
            </Link>
          ))}
        </div>
      )}
    </Page></Guard>
  );
}
