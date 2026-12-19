"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { api, ApiError, newKey } from "@/lib/api";

const HEARTBEAT_MS = 15_000;

function deviceFingerprint() {
  let id = localStorage.getItem("ss_device");
  if (!id) { id = `web-${newKey()}`; localStorage.setItem("ss_device", id); }
  return id;
}

interface Authorized { sessionId: string; playbackToken: string; resumePositionSec: number }

/**
 * Playback flow: authorize (entitlement + device limit) → redeem one-time token → signed stream URL
 * → heartbeat (progress sync + session renewal) → end. A 410 from the server triggers re-authorisation.
 */
export function Player({ contentId, title }: { contentId: string; title: string }) {
  const video = useRef<HTMLVideoElement>(null);
  const session = useRef<string | null>(null);
  const [src, setSrc] = useState<string | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [resume, setResume] = useState(0);
  const [status, setStatus] = useState("Authorizing playback…");

  const [attempt, setAttempt] = useState(0);
  const restart = useCallback(() => { session.current = null; setSrc(null); setError(null); setStatus("Authorizing playback…"); setAttempt((a) => a + 1); }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const a = await api<Authorized>("/playback/authorize", { method: "POST", idempotencyKey: newKey(), body: { contentId, deviceFingerprint: deviceFingerprint(), deviceName: navigator.userAgent.includes("Mobile") ? "Mobile browser" : "Desktop browser" } });
        if (cancelled) return;
        session.current = a.data.sessionId;
        setResume(a.data.resumePositionSec);
        setStatus("Securing stream…");
        const r = await api<{ streamUrl: string }>("/playback/redeem", { method: "POST", body: { token: a.data.playbackToken } });
        if (cancelled) return;
        setSrc(r.data.streamUrl);
        setStatus("");
      } catch (e) {
        if (!cancelled) { setError(e as ApiError); setStatus(""); }
      }
    })();
    return () => { cancelled = true; };
  }, [contentId, attempt]);

  const beat = useCallback(async (final = false) => {
    const v = video.current, sid = session.current;
    if (!v || !sid || !Number.isFinite(v.currentTime)) return;
    const body = { positionSec: Math.floor(v.currentTime), durationSec: Number.isFinite(v.duration) ? Math.max(1, Math.floor(v.duration)) : undefined, clientTimestamp: new Date().toISOString() };
    try {
      if (final) await api(`/playback/sessions/${sid}/end`, { method: "POST", body });
      else await api(`/playback/sessions/${sid}/heartbeat`, { method: "POST", body });
    } catch (e) {
      const err = e as ApiError;
      if (err.status === 410) { v.pause(); restart(); }
      else if (err.status === 403) { v.pause(); setSrc(null); setError(err); }
    }
  }, [restart]);

  useEffect(() => {
    const t = setInterval(() => { if (video.current && !video.current.paused) void beat(); }, HEARTBEAT_MS);
    const leave = () => void beat(true);
    window.addEventListener("pagehide", leave);
    return () => { clearInterval(t); window.removeEventListener("pagehide", leave); void beat(true); };
  }, [beat]);

  if (error) {
    const needsPlan = ["SUBSCRIPTION_REQUIRED", "SUBSCRIPTION_EXPIRED", "PLAN_UPGRADE_REQUIRED"].includes(error.code);
    return (
      <div role="alert" className="flex aspect-video w-full flex-col items-center justify-center gap-3 rounded-xl bg-panel p-6 text-center">
        <p className="text-xl font-bold">{needsPlan ? "Subscription needed" : error.code === "DEVICE_LIMIT_REACHED" ? "Too many devices" : "Playback unavailable"}</p>
        <p className="max-w-md text-muted">{error.message}</p>
        <p className="font-mono text-xs text-zinc-500">{error.code}</p>
        <div className="flex gap-2">
          {needsPlan && <Link href="/plans" className="btn-primary">View plans</Link>}
          {error.code === "DEVICE_LIMIT_REACHED" && <Link href="/account#devices" className="btn-primary">Manage devices</Link>}
          <button className="btn-ghost" onClick={restart}>Retry</button>
        </div>
      </div>
    );
  }
  return (
    <div className="relative">
      {src ? (
        <video
          ref={video} src={src} controls autoPlay playsInline className="aspect-video w-full rounded-xl bg-black" aria-label={`Video player: ${title}`}
          onLoadedMetadata={(e) => { if (resume > 0 && resume < e.currentTarget.duration - 5) e.currentTarget.currentTime = resume; }}
          onPause={() => void beat()} onEnded={() => void beat(true)}
        />
      ) : (
        <div className="flex aspect-video w-full items-center justify-center rounded-xl bg-black text-muted" role="status">{status}</div>
      )}
      {resume > 0 && src && <p className="mt-2 text-xs text-muted">Resuming from {Math.floor(resume / 60)}m {resume % 60}s</p>}
    </div>
  );
}
