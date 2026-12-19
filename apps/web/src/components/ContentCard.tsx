import Link from "next/link";
import type { ContentCard as Card } from "@/lib/types";
import { typeLabel } from "@/lib/format";

export function ContentCard({ item, progress, badge }: { item: Card; progress?: number; badge?: string }) {
  return (
    <Link href={`/title/${item.slug}`} className="group relative block w-36 shrink-0 sm:w-44" aria-label={`${item.title} (${typeLabel[item.type]}, ${item.releaseYear})`}>
      <div className="relative aspect-[2/3] overflow-hidden rounded-lg bg-panel ring-1 ring-white/5 transition group-hover:ring-2 group-hover:ring-brand group-focus-visible:ring-2">
        {item.posterUrl ? (
          <img src={item.posterUrl} alt="" loading="lazy" className="h-full w-full object-cover transition duration-300 group-hover:scale-105" />
        ) : (
          <div className="flex h-full items-center justify-center p-3 text-center text-sm text-muted">{item.title}</div>
        )}
        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/90 to-transparent p-2 pt-8">
          <p className="line-clamp-2 text-sm font-semibold leading-tight">{item.title}</p>
          <p className="text-[11px] text-zinc-400">{typeLabel[item.type]} · {item.releaseYear}</p>
        </div>
        {badge && <span className="absolute left-2 top-2 rounded bg-black/70 px-1.5 py-0.5 text-[10px] font-semibold uppercase">{badge}</span>}
        {item.requiredTier && item.requiredTier > 1 && <span className="absolute right-2 top-2 rounded bg-amber-500/90 px-1.5 py-0.5 text-[10px] font-bold text-black">{item.requiredTier === 3 ? "PREMIUM" : "STANDARD+"}</span>}
      </div>
      {progress !== undefined && (
        <div className="mt-1.5 h-1 overflow-hidden rounded bg-white/10" aria-label={`${progress}% watched`}>
          <div className="h-full bg-brand" style={{ width: `${progress}%` }} />
        </div>
      )}
      {item.reason && <p className="mt-1 line-clamp-1 text-[11px] text-muted">{item.reason}</p>}
    </Link>
  );
}

export function Row({ title, items, progress, href }: { title: string; items: Card[]; progress?: Record<string, number>; href?: string }) {
  if (!items.length) return null;
  return (
    <section className="mb-8" aria-label={title}>
      <div className="mb-3 flex items-baseline justify-between px-4 sm:px-8">
        <h2 className="text-lg font-bold sm:text-xl">{title}</h2>
        {href && <Link href={href} className="text-sm text-muted hover:text-white">See all</Link>}
      </div>
      <div className="scrollbar-none flex gap-3 overflow-x-auto px-4 pb-2 sm:px-8">
        {items.map((it) => <ContentCard key={it.id} item={it} progress={progress?.[it.id]} />)}
      </div>
    </section>
  );
}

export function Grid({ items }: { items: Card[] }) {
  return <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">{items.map((it) => <div key={it.id} className="[&>a]:w-full"><ContentCard item={it} /></div>)}</div>;
}
