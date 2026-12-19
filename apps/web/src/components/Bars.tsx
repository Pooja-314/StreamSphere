/** Minimal accessible bar chart (no chart dependency). */
export function Bars({ data, label }: { data: { name: string; value: number }[]; label: string }) {
  const max = Math.max(1, ...data.map((d) => d.value));
  return (
    <figure aria-label={label}>
      <ul className="space-y-1.5">
        {data.map((d) => (
          <li key={d.name} className="grid grid-cols-[110px_1fr_48px] items-center gap-2 text-xs">
            <span className="truncate text-muted" title={d.name}>{d.name}</span>
            <span className="h-3 rounded bg-white/5"><span className="block h-3 rounded bg-gradient-to-r from-brand to-brand-2" style={{ width: `${(d.value / max) * 100}%` }} /></span>
            <span className="text-right tabular-nums">{d.value}</span>
          </li>
        ))}
      </ul>
    </figure>
  );
}
export function Columns({ data, label }: { data: { name: string; value: number }[]; label: string }) {
  const max = Math.max(1, ...data.map((d) => d.value));
  return (
    <figure aria-label={label}>
      <div className="flex h-40 items-end gap-1">
        {data.map((d) => (
          <div key={d.name} className="flex h-full flex-1 flex-col items-center justify-end gap-1" title={`${d.name}: ${d.value}`}>
            <span className="text-[10px] tabular-nums text-muted">{d.value}</span>
            <span className="w-full rounded-t bg-gradient-to-t from-brand to-brand-2" style={{ height: `${(d.value / max) * 100}%`, minHeight: 2 }} />
          </div>
        ))}
      </div>
      <div className="mt-1 flex gap-1">{data.map((d) => <span key={d.name} className="flex-1 text-center text-[9px] text-muted">{d.name.slice(5)}</span>)}</div>
    </figure>
  );
}
