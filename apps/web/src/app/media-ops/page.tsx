"use client";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { api, newKey } from "@/lib/api";
import type { ContentCard } from "@/lib/types";
import { date } from "@/lib/format";
import { Guard, Page } from "@/components/Guard";
import { Badge, ErrorState, Loading, Notice, Pager, Stat, statusTone } from "@/components/States";

interface Job { id: string; status: string; attempts: number; maxAttempts: number; lastError: string | null; createdAt: string; finishedAt: string | null; result: string | null; asset: { id: string; sourceUrl: string | null; storageKey: string | null; content: { title: string } } }
interface Asset { id: string; status: string; mimeType: string; sizeBytes: number; durationSec: number | null; width: number | null; height: number | null; codec: string | null; thumbnailKey: string | null; createdAt: string; isPrimary: boolean; content: { title: string }; renditions: { label: string; status: string }[] }

const uploadSchema = z.object({ contentId: z.string().min(1, "Choose a title"), file: z.custom<FileList>((v) => v instanceof FileList && v.length === 1, "Choose one video file") });

function MediaOps() {
  const qc = useQueryClient();
  const [tab, setTab] = useState<"jobs" | "assets">("jobs");
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const [msg, setMsg] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const [url, setUrl] = useState("");
  const jobs = useQuery({ queryKey: ["jobs", status, page], queryFn: () => api<Job[]>(`/media/jobs?page=${page}&pageSize=12${status ? `&status=${status}` : ""}`), refetchInterval: 4000 });
  const assets = useQuery({ queryKey: ["assets", page], queryFn: () => api<Asset[]>(`/media/assets?page=${page}&pageSize=12`), enabled: tab === "assets" });
  const titles = useQuery({ queryKey: ["studio-titles"], queryFn: () => api<ContentCard[]>("/catalog?pageSize=100&sort=title") });
  const form = useForm<z.infer<typeof uploadSchema>>({ resolver: zodResolver(uploadSchema) });
  const notify = { onSuccess: () => qc.invalidateQueries({ queryKey: ["jobs"] }), onError: (e: Error) => setMsg({ kind: "error", text: e.message }) };
  const upload = useMutation({
    mutationFn: (v: z.infer<typeof uploadSchema>) => { const fd = new FormData(); fd.append("contentId", v.contentId); fd.append("file", v.file[0]); return api<{ duplicate: boolean }>("/media/uploads", { method: "POST", body: fd }); },
    ...notify, onSuccess: (r) => { setMsg({ kind: "success", text: r.data.duplicate ? "Identical file already uploaded — existing job reused (idempotent)." : "Uploaded and validated. Processing job queued." }); form.reset(); qc.invalidateQueries({ queryKey: ["jobs"] }); },
  });
  const register = useMutation({ mutationFn: () => api("/media/assets", { method: "POST", body: { contentId: form.getValues("contentId"), sourceUrl: url } }), ...notify, onSuccess: () => { setMsg({ kind: "success", text: "Remote sample registered; processing queued." }); setUrl(""); qc.invalidateQueries({ queryKey: ["jobs"] }); } });
  const retry = useMutation({ mutationFn: (id: string) => api(`/media/jobs/${id}/retry`, { method: "POST" }), ...notify, onSuccess: () => { setMsg({ kind: "success", text: "Job re-queued (attempts reset)." }); qc.invalidateQueries({ queryKey: ["jobs"] }); } });
  const reprocess = useMutation({ mutationFn: ({ id, fail }: { id: string; fail: boolean }) => api(`/media/assets/${id}/process`, { method: "POST", idempotencyKey: newKey(), body: { transcode: !fail, simulateFailure: fail } }), ...notify, onSuccess: () => setMsg({ kind: "success", text: "Processing job created." }) });
  const counts = (jobs.data?.meta?.counts ?? {}) as Record<string, number>;
  const meta = (tab === "jobs" ? jobs.data?.meta : assets.data?.meta) as { totalPages: number } | undefined;

  return (
    <Page title="Media operations">
      <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-5">
        {["QUEUED", "RUNNING", "SUCCEEDED", "FAILED", "DEAD"].map((s) => <button key={s} onClick={() => { setTab("jobs"); setStatus(status === s ? "" : s); setPage(1); }} className="text-left" aria-pressed={status === s}><Stat label={s === "DEAD" ? "Dead-letter" : s.toLowerCase()} value={counts[s] ?? 0} /></button>)}
      </div>
      {msg && <div className="mb-4"><Notice kind={msg.kind}>{msg.text}</Notice></div>}
      <section className="card mb-6 p-6" aria-labelledby="up-h">
        <h2 id="up-h" className="mb-4 font-bold">Submit media</h2>
        <form className="grid gap-4 md:grid-cols-[1fr_1fr_auto]" onSubmit={form.handleSubmit((v) => upload.mutate(v))} noValidate>
          <div><label className="label" htmlFor="cid">Title</label><select id="cid" className="input" {...form.register("contentId")}><option value="">Select…</option>{titles.data?.data.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}</select>
            {form.formState.errors.contentId && <p className="mt-1 text-xs text-red-400">{form.formState.errors.contentId.message}</p>}</div>
          <div><label className="label" htmlFor="file">Video file (mp4 / webm / mov)</label><input id="file" type="file" accept="video/mp4,video/webm,video/quicktime" className="input" {...form.register("file")} />
            {form.formState.errors.file && <p className="mt-1 text-xs text-red-400">{String(form.formState.errors.file.message)}</p>}</div>
          <button className="btn-primary self-end" disabled={upload.isPending}>{upload.isPending ? "Uploading…" : "Upload & process"}</button>
        </form>
        <div className="mt-4 flex flex-wrap items-end gap-2 border-t border-line pt-4">
          <div className="min-w-72 flex-1"><label className="label" htmlFor="url">…or register a public https sample URL</label><input id="url" className="input" placeholder="https://…/clip.mp4" value={url} onChange={(e) => setUrl(e.target.value)} /></div>
          <button className="btn-ghost" disabled={!url || register.isPending} onClick={() => register.mutate()}>Register URL</button>
        </div>
      </section>
      <div className="mb-3 flex gap-2" role="tablist">
        {(["jobs", "assets"] as const).map((t) => <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? "btn-light" : "btn-ghost"} onClick={() => { setTab(t); setPage(1); }}>{t === "jobs" ? "Processing jobs" : "Media assets"}</button>)}
      </div>
      {tab === "jobs" ? (jobs.isLoading ? <Loading /> : jobs.error ? <ErrorState error={jobs.error} /> : (
        <div className="card overflow-x-auto"><table className="w-full">
          <thead><tr><th className="th">Title</th><th className="th">Status</th><th className="th">Attempts</th><th className="th">Detail</th><th className="th">Created</th><th className="th"><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>{jobs.data!.data.map((j) => (
            <tr key={j.id}>
              <td className="td"><p className="font-medium">{j.asset.content.title}</p><p className="font-mono text-[10px] text-muted">{j.id}</p></td>
              <td className="td"><Badge tone={statusTone(j.status)}>{j.status}</Badge></td>
              <td className="td">{j.attempts}/{j.maxAttempts}</td>
              <td className="td max-w-xs text-xs">{j.lastError ? <span className="text-red-300">{j.lastError}</span> : j.result ? <span className="text-muted">{(() => { try { const r = JSON.parse(j.result); return `engine: ${r.engine}${r.metadata?.duration_sec ? ` · ${r.metadata.duration_sec}s ${r.metadata.width}×${r.metadata.height}` : ""} · ${r.renditions?.join(", ") ?? ""}`; } catch { return ""; } })()}</span> : "—"}</td>
              <td className="td text-muted">{date(j.createdAt)}</td>
              <td className="td whitespace-nowrap text-right">
                {["FAILED", "DEAD"].includes(j.status) && <button className="btn-primary" onClick={() => retry.mutate(j.id)}>Retry</button>}
              </td>
            </tr>))}</tbody>
        </table></div>
      )) : (assets.isLoading ? <Loading /> : assets.error ? <ErrorState error={assets.error} /> : (
        <div className="card overflow-x-auto"><table className="w-full">
          <thead><tr><th className="th">Thumb</th><th className="th">Title</th><th className="th">Status</th><th className="th">Validated metadata</th><th className="th">Renditions</th><th className="th"><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>{assets.data!.data.map((a) => (
            <tr key={a.id}>
              <td className="td">{a.thumbnailKey ? <img src={`/api/v1/media/assets/${a.id}/thumbnail`} alt="" className="h-10 w-16 rounded object-cover" /> : <span className="text-xs text-muted">—</span>}</td>
              <td className="td">{a.content.title}{a.isPrimary && <span className="ml-2"><Badge tone="sky">primary</Badge></span>}</td>
              <td className="td"><Badge tone={statusTone(a.status)}>{a.status}</Badge></td>
              <td className="td text-xs text-muted">{a.mimeType} · {a.width ? `${a.width}×${a.height}` : "?"} · {a.codec ?? "?"} · {a.durationSec ? `${Math.round(a.durationSec)}s` : "?"}</td>
              <td className="td text-xs">{a.renditions.map((r) => `${r.label} (${r.status.toLowerCase()})`).join(", ") || "—"}</td>
              <td className="td whitespace-nowrap text-right">
                <button className="btn-ghost mr-1" onClick={() => reprocess.mutate({ id: a.id, fail: false })}>Reprocess</button>
                <button className="btn-ghost" title="Creates a job that fails, to exercise retry and dead-letter handling" onClick={() => reprocess.mutate({ id: a.id, fail: true })}>Simulate failure</button>
              </td>
            </tr>))}</tbody>
        </table></div>
      ))}
      <Pager page={page} totalPages={meta?.totalPages ?? 1} onPage={setPage} />
    </Page>
  );
}
export default function MediaOpsPage() { return <Guard roles={["MEDIA_OPS"]}><MediaOps /></Guard>; }
