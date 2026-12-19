"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useState } from "react";
import { useAuth } from "@/lib/auth";
import { Notice } from "./States";

const loginSchema = z.object({ email: z.string().email("Enter a valid email"), password: z.string().min(1, "Password is required") });
const registerSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(80),
  email: z.string().email("Enter a valid email"),
  password: z.string().min(8, "At least 8 characters").regex(/[A-Za-z]/, "Include a letter").regex(/\d/, "Include a digit"),
});
type F = { name?: string; email: string; password: string };

export const DEMO_ACCOUNTS = [
  ["Viewer (Premium)", "viewer01@streamsphere.test"], ["Viewer (expired)", "viewer09@streamsphere.test"], ["Content editor", "editor@streamsphere.test"],
  ["Media ops", "mediaops@streamsphere.test"], ["Support", "support@streamsphere.test"], ["Administrator", "admin@streamsphere.test"],
];

export function AuthForm({ mode }: { mode: "login" | "register" }) {
  const { login, register: signup } = useAuth();
  const router = useRouter();
  const next = useSearchParams().get("next");
  const [err, setErr] = useState<string | null>(null);
  const { register, handleSubmit, setValue, formState: { errors, isSubmitting } } = useForm<F>({ resolver: zodResolver(mode === "login" ? loginSchema : registerSchema) as never });

  const onSubmit = async (v: F) => {
    setErr(null);
    try {
      const u = mode === "login" ? await login(v.email, v.password) : await signup(v.name!, v.email, v.password);
      const home = { CONTENT_EDITOR: "/studio", MEDIA_OPS: "/media-ops", SUBSCRIPTION_SUPPORT: "/support", ADMIN: "/admin", VIEWER: mode === "register" ? "/plans" : "/browse" }[u.role];
      router.push(next && next.startsWith("/") ? next : home);
    } catch (e) { setErr((e as Error).message); }
  };

  return (
    <div className="mx-auto max-w-md px-6 py-16">
      <h1 className="mb-6 text-3xl font-bold">{mode === "login" ? "Sign in" : "Create your account"}</h1>
      <form onSubmit={handleSubmit(onSubmit)} className="card space-y-4 p-6" noValidate>
        {err && <Notice kind="error">{err}</Notice>}
        {mode === "register" && (
          <div><label className="label" htmlFor="name">Name</label><input id="name" className="input" autoComplete="name" {...register("name")} aria-invalid={!!errors.name} />
            {errors.name && <p className="mt-1 text-xs text-red-400">{errors.name.message}</p>}</div>
        )}
        <div><label className="label" htmlFor="email">Email</label><input id="email" type="email" className="input" autoComplete="email" {...register("email")} aria-invalid={!!errors.email} />
          {errors.email && <p className="mt-1 text-xs text-red-400">{errors.email.message}</p>}</div>
        <div><label className="label" htmlFor="password">Password</label><input id="password" type="password" className="input" autoComplete={mode === "login" ? "current-password" : "new-password"} {...register("password")} aria-invalid={!!errors.password} />
          {errors.password && <p className="mt-1 text-xs text-red-400">{errors.password.message}</p>}</div>
        <button className="btn-primary w-full py-3" disabled={isSubmitting}>{isSubmitting ? "Please wait…" : mode === "login" ? "Sign in" : "Create account"}</button>
        <p className="text-center text-sm text-muted">
          {mode === "login" ? <>New here? <Link className="text-white underline" href="/register">Create an account</Link></> : <>Already registered? <Link className="text-white underline" href="/login">Sign in</Link></>}
        </p>
      </form>
      {mode === "login" && (
        <div className="mt-6">
          <p className="label">Demo accounts (synthetic, development only · password Demo@12345)</p>
          <div className="grid grid-cols-2 gap-2">
            {DEMO_ACCOUNTS.map(([label, email]) => (
              <button key={email} type="button" className="btn-ghost justify-start text-left text-xs" onClick={() => { setValue("email", email); setValue("password", "Demo@12345"); }}>{label}</button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
