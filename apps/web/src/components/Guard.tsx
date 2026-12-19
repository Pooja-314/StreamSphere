"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, type ReactNode } from "react";
import { useAuth } from "@/lib/auth";
import { can } from "@/lib/format";
import { Loading } from "./States";

/** UX guard only — every protected action is also authorised by the API. */
export function Guard({ roles, children }: { roles?: string[]; children: ReactNode }) {
  const { user, ready } = useAuth();
  const router = useRouter();
  useEffect(() => { if (ready && !user) router.replace(`/login?next=${encodeURIComponent(location.pathname)}`); }, [ready, user, router]);
  if (!ready || !user) return <div className="px-8"><Loading /></div>;
  if (roles && !can(user.role, ...roles)) {
    return (
      <div className="mx-auto max-w-lg px-6 py-24 text-center">
        <h1 className="text-2xl font-bold">Access denied</h1>
        <p className="mt-2 text-muted">Your role ({user.role}) cannot open this area.</p>
        <Link href="/browse" className="btn-primary mt-6">Back to browsing</Link>
      </div>
    );
  }
  return <>{children}</>;
}

export function Page({ title, actions, children }: { title: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-8">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold sm:text-3xl">{title}</h1>
        {actions}
      </div>
      {children}
    </div>
  );
}
