"use client";
export interface ClientResult<T = any> { ok: boolean; status: number; data: T; error?: { code: string; message: string; details?: { path: string; message: string }[] } }
/** Browser call to the same-origin /api (proxied to the API). The browser sends Origin automatically, which the API's CSRF policy checks. */
export async function call<T = any>(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<ClientResult<T>> {
  try {
    const res = await fetch(path, { method, credentials: "same-origin", headers: { ...(body !== undefined ? { "Content-Type": "application/json" } : {}), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
    const data = (res.headers.get("content-type") ?? "").includes("json") ? await res.json() : null;
    return { ok: res.ok, status: res.status, data, error: res.ok ? undefined : data?.error ?? { code: "ERROR", message: "Something went wrong. Try again." } };
  } catch { return { ok: false, status: 0, data: null as T, error: { code: "NETWORK", message: "Could not reach the server. Check your connection and try again." } }; }
}
/** Multipart upload with progress (fetch cannot report upload progress). */
export function upload(method: string, path: string, form: FormData, onProgress?: (pct: number) => void): Promise<ClientResult> {
  return new Promise((resolve) => {
    const x = new XMLHttpRequest(); x.open(method, path); x.withCredentials = true;
    x.upload.onprogress = (e) => e.lengthComputable && onProgress?.(Math.round((e.loaded / e.total) * 100));
    x.onload = () => { let data: any = null; try { data = JSON.parse(x.responseText); } catch { /* not JSON */ } resolve({ ok: x.status >= 200 && x.status < 300, status: x.status, data, error: x.status >= 400 ? data?.error ?? { code: "ERROR", message: "The upload failed." } : undefined }); };
    x.onerror = () => resolve({ ok: false, status: 0, data: null, error: { code: "NETWORK", message: "The upload was interrupted. Check your connection and try again." } });
    x.send(form);
  });
}
