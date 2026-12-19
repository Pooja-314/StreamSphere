import Link from "next/link";
import type { ContentCard } from "@/lib/types";
import { duration, typeLabel } from "@/lib/format";

export function Hero({ item }: { item: ContentCard }) {
  return (
    <section className="relative h-[62vh] min-h-[420px] w-full overflow-hidden" aria-label={`Featured: ${item.title}`}>
      {item.backdropUrl && <img src={item.backdropUrl} alt="" className="absolute inset-0 h-full w-full object-cover" />}
      <div className="absolute inset-0 bg-gradient-to-r from-ink via-ink/70 to-transparent" />
      <div className="absolute inset-0 bg-gradient-to-t from-ink via-transparent to-transparent" />
      <div className="relative flex h-full max-w-2xl flex-col justify-end gap-4 px-4 pb-16 sm:px-8">
        <p className="text-xs font-bold uppercase tracking-[0.3em] text-brand-2">Featured {typeLabel[item.type]}</p>
        <h1 className="text-4xl font-black tracking-tight sm:text-6xl">{item.title}</h1>
        <p className="text-sm text-zinc-300">{item.releaseYear} · {item.maturityRating} · {duration(item.durationSec)} · {item.genres.map((g) => g.name).join(", ")}</p>
        <p className="line-clamp-3 max-w-xl text-zinc-200">{item.synopsis}</p>
        <div className="flex gap-3">
          <Link href={`/watch/${item.slug}`} className="btn-light px-6">▶ Play</Link>
          <Link href={`/title/${item.slug}`} className="btn-ghost px-6">More info</Link>
        </div>
      </div>
    </section>
  );
}
