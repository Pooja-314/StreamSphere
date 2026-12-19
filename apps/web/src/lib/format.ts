export const duration = (sec: number) => {
  const h = Math.floor(sec / 3600), m = Math.round((sec % 3600) / 60);
  return h ? `${h}h ${m}m` : `${m}m`;
};
export const money = (cents: number, currency = "USD") => new Intl.NumberFormat("en-US", { style: "currency", currency }).format(cents / 100);
export const date = (d: string | Date | null | undefined) => (d ? new Date(d).toLocaleString() : "—");
export const typeLabel = { MOVIE: "Movie", SERIES: "Series", DOCUMENTARY: "Documentary" } as const;
export const can = (role: string | undefined, ...roles: string[]) => !!role && (role === "ADMIN" || roles.includes(role));
