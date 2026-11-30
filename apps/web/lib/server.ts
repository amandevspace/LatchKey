import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import type { Me } from "./types";

const API = process.env.API_INTERNAL_URL ?? "http://localhost:4000";
export interface ApiResult<T> { ok: boolean; status: number; data: T; url: string }
/** Server-side call to the Express API, forwarding the visitor's session cookie. Never cached: responses depend on who is asking. */
export async function api<T = any>(path: string): Promise<ApiResult<T>> {
  const cookie = (await cookies()).toString();
  try {
    const res = await fetch(API + path, { headers: cookie ? { cookie } : {}, cache: "no-store" });
    const data = (res.headers.get("content-type") ?? "").includes("json") ? await res.json() : null;
    return { ok: res.ok, status: res.status, data: data as T, url: res.url };
  } catch { return { ok: false, status: 503, data: null as T, url: path }; } // API unreachable: pages render an error state instead of crashing
}
export async function getMe(): Promise<Me | null> { const r = await api<{ user: Me | null }>("/api/auth/me"); return r.ok ? r.data.user : null; }
export async function requireUser(next: string): Promise<Me> { const me = await getMe(); if (!me) redirect(`/login?next=${encodeURIComponent(next)}`); return me; }
