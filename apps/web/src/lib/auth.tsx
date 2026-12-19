"use client";
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { api, refreshSession, setAccessToken } from "./api";
import type { User } from "./types";

interface AuthState {
  user: User | null; ready: boolean;
  login(email: string, password: string): Promise<User>;
  register(name: string, email: string, password: string): Promise<User>;
  logout(): Promise<void>;
}
const Ctx = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [ready, setReady] = useState(false);
  const qc = useQueryClient();

  useEffect(() => {
    (async () => {
      if (await refreshSession()) {
        const me = await api<User & { role: User["role"] }>("/auth/me").catch(() => null);
        if (me) setUser({ id: me.data.id, email: me.data.email, name: me.data.name, role: me.data.role });
      }
      setReady(true);
    })();
  }, []);

  const start = useCallback((d: { accessToken: string; user: User }) => {
    setAccessToken(d.accessToken);
    setUser(d.user);
    qc.clear();
    return d.user;
  }, [qc]);

  const value: AuthState = {
    user, ready,
    login: async (email, password) => start((await api<{ accessToken: string; user: User }>("/auth/login", { method: "POST", body: { email, password } })).data),
    register: async (name, email, password) => start((await api<{ accessToken: string; user: User }>("/auth/register", { method: "POST", body: { name, email, password } })).data),
    logout: async () => {
      await api("/auth/logout", { method: "POST" }).catch(() => undefined);
      setAccessToken(null);
      setUser(null);
      qc.clear();
    },
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const v = useContext(Ctx);
  if (!v) throw new Error("useAuth must be used inside AuthProvider");
  return v;
}
