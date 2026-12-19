"use client";
import Link from "next/link";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import type { ContentCard } from "@/lib/types";
import { Guard, Page } from "@/components/Guard";
import { Row } from "@/components/ContentCard";
import { Badge, Empty, ErrorState, Loading, Pager, Stat } from "@/components/States";
import { date } from "@/lib/format";

interface H { positionSec: number; durationSec: number; completed: boolean; updatedAt: string; content: ContentCard }
interface Stats { titles_started: number; titles_completed: number; completion_rate: number; total_watch_minutes: number; top_genres: [string, number][] }

function History() {
  const qc = useQueryClient();
  const [page, setPage] = useState(1);
  const cw = useQuery({ queryKey: ["continue"], queryFn: () => api<{ percent: number; content: ContentCard }[]>("/me/continue-watching") });
  const h = useQuery({ queryKey: ["history", page], queryFn: () => api<H[]>(`/me/history?page=${page}&pageSize=15`) });
  const stats = useQuery({ queryKey: ["stats"], queryFn: () => api<Stats>("/me/stats"), retry: false });
  const remove = useMutation({ mutationFn: (id: string) => api(`/me/history/${id}`, { method: "DELETE" }), onSuccess: () => { qc.invalidateQueries({ queryKey: ["history"] }); qc.invalidateQueries({ queryKey: ["continue"] }); } });
  const meta = h.data?.meta as { totalPages: number } | undefined;
  return (
    <div>
      <div className="pt-6"><Row title="Continue watching" items={(cw.data?.data ?? []).map((c) => c.content)} progress={Object.fromEntries((cw.data?.data ?? []).map((c) => [c.content.id, c.percent]))} /></div>
      <Page title="Watch history">
        {stats.data && (
          <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-4">
            <Stat label="Watch time" value={`${stats.data.data.total_watch_minutes} min`} />
            <Stat label="Titles started" value={stats.data.data.titles_started} />
            <Stat label="Completion rate" value={`${Math.round(stats.data.data.completion_rate * 100)}%`} />
            <Stat label="Top genre" value={stats.data.data.top_genres[0]?.[0] ?? "—"} hint="computed by the FastAPI analytics service" />
          </div>
        )}
        {stats.error && <p className="mb-4 text-xs text-muted">Viewing analytics are temporarily unavailable (analytics service offline).</p>}
        {h.isLoading ? <Loading /> : h.error ? <ErrorState error={h.error} /> : !h.data!.data.length ? <Empty title="Nothing watched yet">Start a title and your progress will appear here.</Empty> : (
          <div className="card overflow-x-auto">
            <table className="w-full"><thead><tr><th className="th">Title</th><th className="th">Progress</th><th className="th">Last watched</th><th className="th"><span className="sr-only">Actions</span></th></tr></thead>
              <tbody>{h.data!.data.map((x) => (
                <tr key={x.content.id}>
                  <td className="td"><Link href={`/title/${x.content.slug}`} className="font-medium hover:underline">{x.content.title}</Link></td>
                  <td className="td">{x.completed ? <Badge tone="green">Completed</Badge> : `${Math.round((x.positionSec / x.durationSec) * 100)}%`}</td>
                  <td className="td text-muted">{date(x.updatedAt)}</td>
                  <td className="td text-right"><Link href={`/watch/${x.content.slug}`} className="btn-ghost mr-2">{x.completed ? "Watch again" : "Resume"}</Link><button className="btn-ghost" onClick={() => remove.mutate(x.content.id)}>Remove</button></td>
                </tr>))}</tbody>
            </table>
          </div>
        )}
        <Pager page={page} totalPages={meta?.totalPages ?? 1} onPage={setPage} />
      </Page>
    </div>
  );
}
export default function HistoryPage() { return <Guard><History /></Guard>; }
