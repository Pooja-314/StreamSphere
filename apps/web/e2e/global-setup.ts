import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

/** Gives one title a locally stored, processed video so playback works without internet access. */
export default async function globalSetup() {
  const base = process.env.E2E_BASE_URL ?? "http://localhost:3000";
  const login = await fetch(`${base}/api/v1/auth/login`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: "mediaops@streamsphere.test", password: "Demo@12345" }) });
  const token = (await login.json()).data.accessToken;
  const h = { authorization: `Bearer ${token}` };
  const title = (await (await fetch(`${base}/api/v1/catalog/the-quiet-harbor`)).json()).data;
  const clip = path.join(__dirname, ".clip.mp4");
  if (!fs.existsSync(clip)) {
    execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=duration=20:size=1280x720:rate=24", "-f", "lavfi", "-i", "sine=frequency=330:duration=20", "-c:v", "libx264", "-preset", "veryfast", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", "-movflags", "+faststart", clip]);
  }
  const fd = new FormData();
  fd.append("contentId", title.id);
  fd.append("file", new Blob([fs.readFileSync(clip)], { type: "video/mp4" }), "e2e-clip.mp4");
  const up = await (await fetch(`${base}/api/v1/media/uploads`, { method: "POST", headers: h, body: fd })).json();
  for (let i = 0; i < 30; i++) {
    const job = (await (await fetch(`${base}/api/v1/media/jobs/${up.data.job.id}`, { headers: h })).json()).data;
    if (job.status === "SUCCEEDED") break;
    await new Promise((r) => setTimeout(r, 1000));
  }
  await fetch(`${base}/api/v1/media/assets/${up.data.asset.id}/primary`, { method: "POST", headers: h });
}
