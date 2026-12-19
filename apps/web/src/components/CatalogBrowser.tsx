"use client";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "@/lib/api";
import type { ContentCard, Genre } from "@/lib/types";
import { Grid } from "./ContentCard";
import { Empty, ErrorState, Loading, Pager } from "./States";

export function CatalogBrowser({ type, genre, initialQ = "", showSearch = false }: { type?: string; genre?: string; initialQ?: string; showSearch?: boolean }) {
  const [q, setQ] = useState(initialQ);
  const [term, setTerm] = useState(initialQ);
  const [g, setG] = useState(genre ?? "");
  const [t, setT] = useState(type ?? "");
  const [sort, setSort] = useState("popular");
  const [page, setPage] = useState(1);
  const genres = useQuery({ queryKey: ["genres"], queryFn: () => api<Genre[]>("/genres") });
  const params = new URLSearchParams({ page: String(page), pageSize: "24", sort, ...(term ? { q: term } : {}), ...(g ? { genre: g } : {}), ...(t ? { type: t } : {}) });
  const list = useQuery({ queryKey: ["catalog", params.toString()], queryFn: () => api<ContentCard[]>(`/catalog?${params}`) });
  const meta = list.data?.meta as { total: number; totalPages: number } | undefined;

  return (
    <div>
      <form className="mb-6 flex flex-wrap items-end gap-3" role="search" onSubmit={(e) => { e.preventDefault(); setTerm(q.trim()); setPage(1); }}>
        {showSearch && (
          <div className="min-w-60 flex-1">
            <label className="label" htmlFor="q">Search titles</label>
            <input id="q" className="input" placeholder="e.g. Neon, heist, space…" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
        )}
        {!type && (
          <div>
            <label className="label" htmlFor="type">Type</label>
            <select id="type" className="input" value={t} onChange={(e) => { setT(e.target.value); setPage(1); }}>
              <option value="">All types</option><option value="MOVIE">Movies</option><option value="SERIES">Series</option><option value="DOCUMENTARY">Documentaries</option>
            </select>
          </div>
        )}
        {!genre && (
          <div>
            <label className="label" htmlFor="genre">Genre</label>
            <select id="genre" className="input" value={g} onChange={(e) => { setG(e.target.value); setPage(1); }}>
              <option value="">All genres</option>
              {genres.data?.data.map((x) => <option key={x.slug} value={x.slug}>{x.name}</option>)}
            </select>
          </div>
        )}
        <div>
          <label className="label" htmlFor="sort">Sort by</label>
          <select id="sort" className="input" value={sort} onChange={(e) => { setSort(e.target.value); setPage(1); }}>
            <option value="popular">Most popular</option><option value="newest">Recently added</option><option value="year">Release year</option><option value="title">Title A–Z</option>
          </select>
        </div>
        {showSearch && <button className="btn-primary" type="submit">Search</button>}
      </form>
      {list.isLoading ? <Loading /> : list.error ? <ErrorState error={list.error} onRetry={() => list.refetch()} /> : !list.data?.data.length ? (
        <Empty title="No titles match">Try a different search term or clear the filters.</Empty>
      ) : (
        <>
          <p className="mb-3 text-sm text-muted">{meta?.total} title(s)</p>
          <Grid items={list.data.data} />
          <Pager page={page} totalPages={meta?.totalPages ?? 1} onPage={setPage} />
        </>
      )}
    </div>
  );
}
