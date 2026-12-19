"use client";
import Link from "next/link";
import { use } from "react";
import { useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { ContentCard } from "@/lib/types";
import { Guard, Page } from "@/components/Guard";
import { Empty, ErrorState, Loading } from "@/components/States";
import { duration } from "@/lib/format";

function Playlist({ id }: { id: string }) {
  const qc = useQueryClient();
  const router = useRouter();
  const q = useQuery({ queryKey: ["playlist", id], queryFn: () => api<{ name: string; items: { content: ContentCard }[] }>(`/me/playlists/${id}`) });
  const remove = useMutation({ mutationFn: (cid: string) => api(`/me/playlists/${id}/items/${cid}`, { method: "DELETE" }), onSuccess: () => qc.invalidateQueries({ queryKey: ["playlist", id] }) });
  const del = useMutation({ mutationFn: () => api(`/me/playlists/${id}`, { method: "DELETE" }), onSuccess: () => { qc.invalidateQueries({ queryKey: ["playlists"] }); router.push("/playlists"); } });
  if (q.isLoading) return <div className="px-8"><Loading /></div>;
  if (q.error) return <div className="p-8"><ErrorState error={q.error} /></div>;
  const p = q.data!.data;
  return (
    <Page title={p.name} actions={<button className="btn-ghost" onClick={() => confirm("Delete this playlist?") && del.mutate()}>Delete playlist</button>}>
      {!p.items.length ? <Empty title="This playlist is empty">Open any title and choose “Add to playlist”.</Empty> : (
        <ol className="space-y-2">
          {p.items.map(({ content: c }, i) => (
            <li key={c.id} className="card flex items-center gap-4 p-3">
              <span className="w-6 text-center text-muted">{i + 1}</span>
              {c.posterUrl && <img src={c.posterUrl} alt="" className="h-16 w-11 rounded object-cover" />}
              <Link href={`/title/${c.slug}`} className="flex-1"><p className="font-semibold">{c.title}</p><p className="text-xs text-muted">{c.releaseYear} · {duration(c.durationSec)}</p></Link>
              <Link href={`/watch/${c.slug}`} className="btn-ghost">▶</Link>
              <button className="btn-ghost" onClick={() => remove.mutate(c.id)} aria-label={`Remove ${c.title}`}>Remove</button>
            </li>
          ))}
        </ol>
      )}
    </Page>
  );
}
export default function PlaylistPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return <Guard><Playlist id={id} /></Guard>;
}
