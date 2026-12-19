"use client";
import Link from "next/link";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { ContentCard, Genre } from "@/lib/types";
import { date, typeLabel } from "@/lib/format";
import { Guard, Page } from "@/components/Guard";
import { Badge, ErrorState, Loading, Notice, Pager, statusTone } from "@/components/States";

function Studio() {
  const qc = useQueryClient();
  const [status, setStatus] = useState("");
  const [q, setQ] = useState("");
  const [page, setPage] = useState(1);
  const [genre, setGenre] = useState("");
  const [msg, setMsg] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const params = new URLSearchParams({ page: String(page), pageSize: "15", ...(status ? { status } : {}), ...(q ? { q } : {}) });
  const list = useQuery({ queryKey: ["studio", params.toString()], queryFn: () => api<(ContentCard & { updatedAt: string; _count: { assets: number } })[]>(`/studio/content?${params}`) });
  const genres = useQuery({ queryKey: ["genres"], queryFn: () => api<Genre[]>("/genres") });
  const act = useMutation({
    mutationFn: ({ id, action }: { id: string; action: "publish" | "unpublish" }) => api(`/studio/content/${id}/${action}`, { method: "POST" }),
    onSuccess: (_d, v) => { setMsg({ kind: "success", text: v.action === "publish" ? "Published — now visible in the catalogue" : "Moved back to draft" }); qc.invalidateQueries({ queryKey: ["studio"] }); },
    onError: (e) => setMsg({ kind: "error", text: `${(e as Error).message}${(e as unknown as { details?: string[] }).details ? ": " + (e as unknown as { details: string[] }).details.join(", ") : ""}` }),
  });
  const addGenre = useMutation({
    mutationFn: () => api("/studio/genres", { method: "POST", body: { name: genre } }),
    onSuccess: () => { setGenre(""); qc.invalidateQueries({ queryKey: ["genres"] }); setMsg({ kind: "success", text: "Genre added" }); },
    onError: (e) => setMsg({ kind: "error", text: (e as Error).message }),
  });
  const meta = list.data?.meta as { totalPages: number; total: number } | undefined;
  return (
    <Page title="Content studio" actions={<Link href="/studio/new" className="btn-primary">+ New title</Link>}>
      {msg && <div className="mb-4"><Notice kind={msg.kind}>{msg.text}</Notice></div>}
      <div className="grid gap-6 lg:grid-cols-[1fr_280px]">
        <div>
          <div className="mb-4 flex flex-wrap gap-2">
            <input className="input max-w-xs" placeholder="Search titles" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} aria-label="Search titles" />
            <select className="input w-auto" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} aria-label="Status filter">
              <option value="">All statuses</option><option>DRAFT</option><option>PUBLISHED</option><option>ARCHIVED</option>
            </select>
            <span className="self-center text-sm text-muted">{meta?.total ?? 0} titles</span>
          </div>
          {list.isLoading ? <Loading /> : list.error ? <ErrorState error={list.error} /> : (
            <div className="card overflow-x-auto"><table className="w-full">
              <thead><tr><th className="th">Title</th><th className="th">Type</th><th className="th">Status</th><th className="th">Media</th><th className="th">Updated</th><th className="th"><span className="sr-only">Actions</span></th></tr></thead>
              <tbody>{list.data!.data.map((c) => (
                <tr key={c.id}>
                  <td className="td"><div className="flex items-center gap-3">{c.posterUrl && <img src={c.posterUrl} alt="" className="h-12 w-8 rounded object-cover" />}<span className="font-medium">{c.title}</span></div></td>
                  <td className="td">{typeLabel[c.type]}</td>
                  <td className="td"><Badge tone={statusTone(c.status!)}>{c.status}</Badge></td>
                  <td className="td">{c._count.assets}</td>
                  <td className="td text-muted">{date(c.updatedAt)}</td>
                  <td className="td whitespace-nowrap text-right">
                    <Link href={`/studio/${c.id}`} className="btn-ghost mr-2">Edit</Link>
                    {c.status === "PUBLISHED" ? <button className="btn-ghost" onClick={() => act.mutate({ id: c.id, action: "unpublish" })}>Unpublish</button> : <button className="btn-primary" onClick={() => act.mutate({ id: c.id, action: "publish" })}>Publish</button>}
                  </td>
                </tr>))}</tbody>
            </table></div>
          )}
          <Pager page={page} totalPages={meta?.totalPages ?? 1} onPage={setPage} />
        </div>
        <aside className="card h-fit p-4" aria-label="Genre management">
          <h2 className="mb-3 font-bold">Genres</h2>
          <form className="mb-3 flex gap-2" onSubmit={(e) => { e.preventDefault(); if (genre.trim()) addGenre.mutate(); }}>
            <input className="input" placeholder="New genre" value={genre} onChange={(e) => setGenre(e.target.value)} aria-label="New genre name" />
            <button className="btn-primary">Add</button>
          </form>
          <ul className="space-y-1 text-sm">{genres.data?.data.map((g) => <li key={g.slug} className="flex justify-between"><span>{g.name}</span><span className="text-muted">{g.count}</span></li>)}</ul>
        </aside>
      </div>
    </Page>
  );
}
export default function StudioPage() { return <Guard roles={["CONTENT_EDITOR"]}><Studio /></Guard>; }
