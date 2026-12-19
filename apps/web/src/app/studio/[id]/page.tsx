"use client";
import { use, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useFieldArray, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { api } from "@/lib/api";
import type { Genre } from "@/lib/types";
import { Guard, Page } from "@/components/Guard";
import { Badge, Loading, Notice, statusTone } from "@/components/States";

const schema = z.object({
  title: z.string().trim().min(1, "Title is required").max(200),
  type: z.enum(["MOVIE", "SERIES", "DOCUMENTARY"]),
  synopsis: z.string().trim().min(10, "At least 10 characters").max(4000),
  releaseYear: z.coerce.number().int().min(1900).max(2100),
  durationMin: z.coerce.number().int().min(1, "Minimum 1 minute").max(6000),
  maturityRating: z.enum(["G", "PG", "PG-13", "R", "TV-MA"]),
  posterUrl: z.string().regex(/^(https:\/\/\S+|\/[\w\-./]+)$/, "https URL or /path").or(z.literal("")),
  backdropUrl: z.string().regex(/^(https:\/\/\S+|\/[\w\-./]+)$/, "https URL or /path").or(z.literal("")),
  requiredTier: z.coerce.number().int().min(1).max(3),
  featured: z.boolean(),
  genreIds: z.array(z.string()),
  metadata: z.array(z.object({ key: z.string().trim().min(1).max(50), value: z.string().max(1000) })),
});
type F = z.infer<typeof schema>;
interface Detail { id: string; status: string; title: string; type: F["type"]; synopsis: string; releaseYear: number; durationSec: number; maturityRating: F["maturityRating"]; posterUrl: string | null; backdropUrl: string | null; requiredTier: number; featured: boolean; genres: Genre[]; metadata: Record<string, string>; assets: { id: string; status: string; thumbnailKey: string | null; durationSec: number | null; width: number | null; height: number | null }[] }

function Editor({ id }: { id: string }) {
  const isNew = id === "new";
  const router = useRouter();
  const qc = useQueryClient();
  const [msg, setMsg] = useState<{ kind: "success" | "error"; text: string } | null>(null);
  const genres = useQuery({ queryKey: ["genres"], queryFn: () => api<Genre[]>("/genres") });
  const item = useQuery({ queryKey: ["studio-item", id], queryFn: () => api<Detail>(`/studio/content/${id}`), enabled: !isNew });
  const form = useForm<F>({ resolver: zodResolver(schema) as never, defaultValues: { type: "MOVIE", maturityRating: "PG-13", requiredTier: 1, featured: false, genreIds: [], metadata: [{ key: "director", value: "" }], posterUrl: "", backdropUrl: "", releaseYear: 2026, durationMin: 90 } });
  const meta = useFieldArray({ control: form.control, name: "metadata" });
  useEffect(() => {
    const d = item.data?.data;
    if (d) form.reset({ title: d.title, type: d.type, synopsis: d.synopsis, releaseYear: d.releaseYear, durationMin: Math.round(d.durationSec / 60), maturityRating: d.maturityRating, posterUrl: d.posterUrl ?? "", backdropUrl: d.backdropUrl ?? "", requiredTier: d.requiredTier, featured: d.featured, genreIds: d.genres.map((g) => g.id!), metadata: Object.entries(d.metadata).map(([key, value]) => ({ key, value })) });
  }, [item.data, form]);
  const err = (e: unknown) => setMsg({ kind: "error", text: (e as Error).message + ((e as { details?: unknown }).details ? ` — ${JSON.stringify((e as { details: unknown }).details)}` : "") });
  const save = useMutation({
    mutationFn: (v: F) => {
      const body = { ...v, durationSec: v.durationMin * 60, posterUrl: v.posterUrl || null, backdropUrl: v.backdropUrl || null, metadata: Object.fromEntries(v.metadata.filter((m) => m.key).map((m) => [m.key, m.value])), durationMin: undefined };
      return isNew ? api<{ id: string }>("/studio/content", { method: "POST", body }) : api<{ id: string }>(`/studio/content/${id}`, { method: "PATCH", body });
    },
    onSuccess: (r) => { qc.invalidateQueries({ queryKey: ["studio"] }); if (isNew) router.replace(`/studio/${r.data.id}`); else { setMsg({ kind: "success", text: "Saved" }); qc.invalidateQueries({ queryKey: ["studio-item", id] }); } },
    onError: err,
  });
  const lifecycle = useMutation({ mutationFn: (a: "publish" | "unpublish") => api(`/studio/content/${id}/${a}`, { method: "POST" }), onSuccess: () => { setMsg({ kind: "success", text: "Status updated" }); qc.invalidateQueries({ queryKey: ["studio-item", id] }); }, onError: err });
  const thumb = useMutation({ mutationFn: (assetId: string) => api(`/studio/content/${id}/thumbnail-from-asset`, { method: "POST", body: { assetId } }), onSuccess: () => { setMsg({ kind: "success", text: "Backdrop set from generated thumbnail" }); qc.invalidateQueries({ queryKey: ["studio-item", id] }); }, onError: err });
  if (!isNew && item.isLoading) return <Loading />;
  const d = item.data?.data;
  const e = form.formState.errors;
  return (
    <Page title={isNew ? "New title" : `Edit: ${d?.title}`} actions={d && (
      <div className="flex items-center gap-2"><Badge tone={statusTone(d.status)}>{d.status}</Badge>
        {d.status === "PUBLISHED" ? <button className="btn-ghost" onClick={() => lifecycle.mutate("unpublish")}>Unpublish</button> : <button className="btn-primary" onClick={() => lifecycle.mutate("publish")}>Publish</button>}</div>)}>
      {msg && <div className="mb-4"><Notice kind={msg.kind}>{msg.text}</Notice></div>}
      <form className="grid gap-6 lg:grid-cols-3" onSubmit={form.handleSubmit((v) => save.mutate(v))} noValidate>
        <div className="card space-y-4 p-6 lg:col-span-2">
          <div><label className="label" htmlFor="title">Title</label><input id="title" className="input" {...form.register("title")} />{e.title && <p className="mt-1 text-xs text-red-400">{e.title.message}</p>}</div>
          <div><label className="label" htmlFor="syn">Synopsis</label><textarea id="syn" rows={4} className="input" {...form.register("synopsis")} />{e.synopsis && <p className="mt-1 text-xs text-red-400">{e.synopsis.message}</p>}</div>
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <div><label className="label" htmlFor="type">Type</label><select id="type" className="input" {...form.register("type")}><option value="MOVIE">Movie</option><option value="SERIES">Series</option><option value="DOCUMENTARY">Documentary</option></select></div>
            <div><label className="label" htmlFor="year">Year</label><input id="year" type="number" className="input" {...form.register("releaseYear")} /></div>
            <div><label className="label" htmlFor="dur">Minutes</label><input id="dur" type="number" className="input" {...form.register("durationMin")} />{e.durationMin && <p className="mt-1 text-xs text-red-400">{e.durationMin.message}</p>}</div>
            <div><label className="label" htmlFor="mr">Rating</label><select id="mr" className="input" {...form.register("maturityRating")}>{["G", "PG", "PG-13", "R", "TV-MA"].map((r) => <option key={r}>{r}</option>)}</select></div>
          </div>
          <fieldset><legend className="label">Genres</legend><div className="flex flex-wrap gap-3">
            {genres.data?.data.map((g) => <label key={g.slug} className="flex items-center gap-1.5 text-sm"><input type="checkbox" value={g.id} {...form.register("genreIds")} />{g.name}</label>)}
          </div></fieldset>
          <fieldset><legend className="label">Metadata</legend>
            {meta.fields.map((f, i) => (
              <div key={f.id} className="mb-2 flex gap-2">
                <input className="input w-40" placeholder="key" aria-label="Metadata key" {...form.register(`metadata.${i}.key`)} />
                <input className="input" placeholder="value" aria-label="Metadata value" {...form.register(`metadata.${i}.value`)} />
                <button type="button" className="btn-ghost" onClick={() => meta.remove(i)} aria-label="Remove field">✕</button>
              </div>))}
            <button type="button" className="btn-ghost" onClick={() => meta.append({ key: "", value: "" })}>+ Add field</button>
          </fieldset>
        </div>
        <div className="space-y-4">
          <div className="card space-y-4 p-6">
            <div><label className="label" htmlFor="poster">Poster URL</label><input id="poster" className="input" {...form.register("posterUrl")} />{e.posterUrl && <p className="mt-1 text-xs text-red-400">{e.posterUrl.message}</p>}</div>
            {form.watch("posterUrl") && <img src={form.watch("posterUrl")} alt="Poster preview" className="w-32 rounded" />}
            <div><label className="label" htmlFor="bd">Backdrop URL</label><input id="bd" className="input" {...form.register("backdropUrl")} /></div>
            <div><label className="label" htmlFor="tier">Required plan</label><select id="tier" className="input" {...form.register("requiredTier")}><option value={1}>Basic</option><option value={2}>Standard</option><option value={3}>Premium</option></select></div>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" {...form.register("featured")} /> Featured on home page</label>
            <button className="btn-primary w-full" disabled={save.isPending}>{save.isPending ? "Saving…" : isNew ? "Create draft" : "Save changes"}</button>
          </div>
          {d && (
            <div className="card p-6"><h2 className="mb-3 font-bold">Media & thumbnails</h2>
              {!d.assets.length && <p className="text-sm text-muted">No media yet. Media Ops can upload a file for this title.</p>}
              <ul className="space-y-3">{d.assets.map((a) => (
                <li key={a.id} className="text-sm">
                  <div className="flex items-center justify-between"><Badge tone={statusTone(a.status)}>{a.status}</Badge><span className="text-xs text-muted">{a.width ? `${a.width}×${a.height}` : ""} {a.durationSec ? `${Math.round(a.durationSec)}s` : ""}</span></div>
                  {a.thumbnailKey && <><img src={`/api/v1/media/assets/${a.id}/thumbnail`} alt="Generated thumbnail" className="mt-2 w-full rounded" /><button type="button" className="btn-ghost mt-2 w-full" onClick={() => thumb.mutate(a.id)}>Use as backdrop</button></>}
                </li>))}</ul>
            </div>
          )}
        </div>
      </form>
    </Page>
  );
}
export default function EditorPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  return <Guard roles={["CONTENT_EDITOR"]}><Editor id={id} /></Guard>;
}
