export type Role = "VIEWER" | "CONTENT_EDITOR" | "MEDIA_OPS" | "SUBSCRIPTION_SUPPORT" | "ADMIN";
export interface User { id: string; email: string; name: string; role: Role }
export interface Genre { id?: string; name: string; slug: string; count?: number }
export interface ContentCard {
  id: string; slug: string; title: string; type: "MOVIE" | "SERIES" | "DOCUMENTARY"; synopsis: string; releaseYear: number; durationSec: number;
  maturityRating: string; posterUrl: string | null; backdropUrl: string | null; genres: Genre[]; requiredTier?: number; featured?: boolean; status?: string; reason?: string;
}
export interface ContentDetail extends ContentCard {
  metadata: Record<string, string>; playable: boolean; related: ContentCard[]; inWatchlist: boolean; progress: { positionSec: number; completed: boolean } | null;
}
export interface Plan { id: string; code: string; name: string; priceCents: number; currency: string; maxDevices: number; maxQuality: string; tier: number }
