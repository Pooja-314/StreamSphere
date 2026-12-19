"use client";
import Link from "next/link";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { api } from "@/lib/api";
import { Guard, Page } from "@/components/Guard";
import { Empty, ErrorState, Loading, Notice } from "@/components/States";

const schema = z.object({ name: z.string().trim().min(1, "Name is required").max(60) });
interface PL { id: string; name: string; itemCount: number; posters: (string | null)[] }

function Playlists() {
  const qc = useQueryClient();
  const [err, setErr] = useState<string | null>(null);
  const q = useQuery({ queryKey: ["playlists"], queryFn: () => api<PL[]>("/me/playlists") });
  const { register, handleSubmit, reset, formState: { errors } } = useForm<{ name: string }>({ resolver: zodResolver(schema) });
  const create = useMutation({
    mutationFn: (v: { name: string }) => api("/me/playlists", { method: "POST", body: v }),
    onSuccess: () => { reset(); setErr(null); qc.invalidateQueries({ queryKey: ["playlists"] }); },
    onError: (e) => setErr((e as Error).message),
  });
  return (
    <Page title="Playlists">
      <form onSubmit={handleSubmit((v) => create.mutate(v))} className="mb-6 flex max-w-lg gap-2" noValidate>
        <div className="flex-1"><label htmlFor="pl" className="sr-only">Playlist name</label><input id="pl" className="input" placeholder="New playlist name" {...register("name")} />
          {errors.name && <p className="mt-1 text-xs text-red-400">{errors.name.message}</p>}</div>
        <button className="btn-primary" disabled={create.isPending}>Create</button>
      </form>
      {err && <div className="mb-4"><Notice kind="error">{err}</Notice></div>}
      {q.isLoading ? <Loading /> : q.error ? <ErrorState error={q.error} /> : !q.data!.data.length ? <Empty title="No playlists yet">Create one above, then add titles from any details page.</Empty> : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {q.data!.data.map((p) => (
            <Link key={p.id} href={`/playlists/${p.id}`} className="card overflow-hidden transition hover:border-brand">
              <div className="grid h-32 grid-cols-4 bg-black">{p.posters.map((src, i) => src ? <img key={i} src={src} alt="" className="h-full w-full object-cover" /> : null)}</div>
              <div className="p-4"><p className="font-semibold">{p.name}</p><p className="text-sm text-muted">{p.itemCount} title(s)</p></div>
            </Link>
          ))}
        </div>
      )}
    </Page>
  );
}
export default function PlaylistsPage() { return <Guard><Playlists /></Guard>; }
