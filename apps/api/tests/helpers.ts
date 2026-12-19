import request from "supertest";
import { createApp } from "../src/app";
import { prisma } from "../src/db";
import { resetDatabase, seed } from "../prisma/seed";

export const app = createApp();
export const api = () => request(app);
export const PASSWORD = "Demo@12345";

export async function freshDb() {
  await resetDatabase();
  await seed();
}

export async function login(email: string) {
  const r = await api().post("/api/v1/auth/login").send({ email, password: PASSWORD });
  if (r.status !== 200) throw new Error(`login failed for ${email}: ${r.status} ${JSON.stringify(r.body)}`);
  return r.body.data.accessToken as string;
}
export const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

export async function contentId(slug = "neon-horizon") {
  return (await prisma.content.findUniqueOrThrow({ where: { slug } })).id;
}
/** A published title whose required tier is 1 (watchable on every plan). */
export async function tier1Content() {
  return (await prisma.content.findFirstOrThrow({ where: { status: "PUBLISHED", requiredTier: 1 }, orderBy: { slug: "asc" } })).id;
}
export const userId = async (email: string) => (await prisma.user.findUniqueOrThrow({ where: { email } })).id;
export { prisma };
