"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Alert, Button, Card, Field, Input } from "@/components/ui/ui";
import { call, type ClientResult } from "@/lib/client";

const safeNext = (n?: string) => (n && n.startsWith("/") && !n.startsWith("//") && !n.includes("\\") ? n : "/account"); // never redirect off-site
const fieldErrors = (r?: ClientResult) => Object.fromEntries((r?.error?.details ?? []).map((d) => [d.path, d.message]));
function Shell({ title, sub, children }: { title: string; sub?: string; children: React.ReactNode }) { return <div className="mx-auto w-full max-w-md px-4 py-16"><h1 className="text-2xl font-semibold tracking-tight">{title}</h1>{sub && <p className="mt-2 text-sm text-zinc-400">{sub}</p>}<Card className="mt-6 p-6">{children}</Card></div>; }

export function LoginForm({ next }: { next?: string }) {
  const router = useRouter(), [busy, setBusy] = useState(false), [err, setErr] = useState("");
  return (
    <Shell title="Sign in" sub="Welcome back.">
      <form className="space-y-4" onSubmit={async (e) => { e.preventDefault(); setBusy(true); setErr(""); const f = new FormData(e.currentTarget);
        const r = await call("POST", "/api/auth/login", { email: f.get("email"), password: f.get("password") }); setBusy(false);
        if (!r.ok) return setErr(r.error?.message ?? "Sign in failed."); router.push(safeNext(next)); router.refresh(); }}>
        <Field label="Email" htmlFor="email"><Input id="email" name="email" type="email" autoComplete="email" required /></Field>
        <Field label="Password" htmlFor="password"><Input id="password" name="password" type="password" autoComplete="current-password" required /></Field>
        {err && <Alert tone="error">{err}</Alert>}<Button type="submit" disabled={busy} className="w-full">{busy ? "Signing in…" : "Sign in"}</Button>
        <p className="flex justify-between text-sm text-zinc-400"><Link className="hover:text-white" href="/forgot-password">Forgot your password?</Link><Link className="hover:text-white" href="/signup">Create an account</Link></p>
      </form>
    </Shell>
  );
}
export function SignupForm() {
  const router = useRouter(), [busy, setBusy] = useState(false), [r, setR] = useState<ClientResult>(), fe = fieldErrors(r);
  return (
    <Shell title="Create your account" sub="An account lets you download resources and see what you own.">
      <form className="space-y-4" onSubmit={async (e) => { e.preventDefault(); setBusy(true); const f = new FormData(e.currentTarget);
        const res = await call("POST", "/api/auth/signup", { name: f.get("name"), email: f.get("email"), password: f.get("password"), marketingOptIn: f.get("marketing") === "on" }); setBusy(false); setR(res);
        if (res.ok) { router.push("/account"); router.refresh(); } }}>
        <Field label="Name" htmlFor="name" error={fe.name}><Input id="name" name="name" autoComplete="name" required maxLength={80} /></Field>
        <Field label="Email" htmlFor="email" error={fe.email}><Input id="email" name="email" type="email" autoComplete="email" required /></Field>
        <Field label="Password" htmlFor="password" hint="At least 8 characters." error={fe.password}><Input id="password" name="password" type="password" autoComplete="new-password" minLength={8} required /></Field>
        <label className="flex items-start gap-2 text-sm text-zinc-300"><input type="checkbox" name="marketing" className="mt-1" /><span>Send me occasional product updates (optional). Creating an account never subscribes you automatically.</span></label>
        {r && !r.ok && !Object.keys(fe).length && <Alert tone="error">{r.error?.message}</Alert>}<Button type="submit" disabled={busy} className="w-full">{busy ? "Creating account…" : "Create account"}</Button>
        <p className="text-sm text-zinc-400">Already have an account? <Link className="underline underline-offset-4 hover:text-white" href="/login">Sign in</Link></p>
      </form>
    </Shell>
  );
}
export function ForgotForm() {
  const [busy, setBusy] = useState(false), [done, setDone] = useState(false), [err, setErr] = useState("");
  return (
    <Shell title="Reset your password" sub="Enter your email and we will send a reset link if an account exists.">
      {done ? <Alert tone="success" title="Check your email">If an account exists for that address, a reset link is on its way. The link expires in 1 hour.</Alert> :
      <form className="space-y-4" onSubmit={async (e) => { e.preventDefault(); setBusy(true); setErr(""); const r = await call("POST", "/api/auth/forgot-password", { email: new FormData(e.currentTarget).get("email") }); setBusy(false); r.ok ? setDone(true) : setErr(r.error?.message ?? "Request failed."); }}>
        <Field label="Email" htmlFor="email"><Input id="email" name="email" type="email" autoComplete="email" required /></Field>{err && <Alert tone="error">{err}</Alert>}
        <Button type="submit" disabled={busy} className="w-full">{busy ? "Sending…" : "Send reset link"}</Button></form>}
    </Shell>
  );
}
export function ResetForm({ token }: { token: string }) {
  const router = useRouter(), [busy, setBusy] = useState(false), [err, setErr] = useState(""), [done, setDone] = useState(false);
  return (
    <Shell title="Choose a new password">
      {done ? <Alert tone="success" title="Password updated">All your sessions were signed out. <Link className="underline" href="/login">Sign in</Link> with the new password.</Alert> :
      <form className="space-y-4" onSubmit={async (e) => { e.preventDefault(); setBusy(true); setErr(""); const r = await call("POST", "/api/auth/reset-password", { token, password: new FormData(e.currentTarget).get("password") }); setBusy(false); if (r.ok) { setDone(true); router.refresh(); } else setErr(r.error?.message ?? "Reset failed."); }}>
        <Field label="New password" htmlFor="password" hint="At least 8 characters."><Input id="password" name="password" type="password" autoComplete="new-password" minLength={8} required /></Field>{err && <Alert tone="error">{err}</Alert>}
        <Button type="submit" disabled={busy} className="w-full">{busy ? "Saving…" : "Update password"}</Button></form>}
    </Shell>
  );
}
export function VerifyEmail({ token }: { token: string }) {
  const [state, setState] = useState<"working" | "ok" | "bad">("working");
  useEffect(() => { let live = true; call("POST", "/api/auth/verify-email", { token }).then((r) => live && setState(r.ok ? "ok" : "bad")); return () => { live = false; }; }, [token]);
  return <Shell title="Email verification">{state === "working" ? <p className="text-sm text-zinc-400" aria-live="polite">Verifying…</p> : state === "ok" ? <Alert tone="success" title="Email confirmed">Thanks. You can close this page.</Alert> : <Alert tone="error" title="Link not valid">This verification link is invalid or has expired. Sign in and request a new one from your account page.</Alert>}</Shell>;
}
export function ResendVerification() {
  const [state, setState] = useState<"idle" | "sent" | "err">("idle");
  return <div><Button variant="outline" onClick={async () => setState((await call("POST", "/api/auth/resend-verification", {})).ok ? "sent" : "err")}>Resend verification email</Button>{state === "sent" && <p className="mt-2 text-sm text-emerald-300" role="status">Sent, if your address is not yet verified.</p>}{state === "err" && <p className="mt-2 text-sm text-red-400" role="alert">Could not send. Try again later.</p>}</div>;
}
