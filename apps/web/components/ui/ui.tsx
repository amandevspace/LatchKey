import type { ButtonHTMLAttributes, HTMLAttributes, InputHTMLAttributes, LabelHTMLAttributes, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from "react";
import Link from "next/link";
import { cn } from "@/lib/cn";

const BTN = { primary: "bg-emerald-400 text-zinc-950 hover:bg-emerald-300", outline: "border border-zinc-700 text-zinc-100 hover:bg-zinc-900", ghost: "text-zinc-300 hover:bg-zinc-900", danger: "border border-red-900 text-red-300 hover:bg-red-950" } as const;
const base = "inline-flex items-center justify-center gap-2 rounded-lg px-4 h-10 text-sm font-medium transition-colors disabled:opacity-50 disabled:cursor-not-allowed";
export function Button({ variant = "primary", className, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: keyof typeof BTN }) { return <button className={cn(base, BTN[variant], className)} {...p} />; }
export function ButtonLink({ href, variant = "primary", className, children }: { href: string; variant?: keyof typeof BTN; className?: string; children: ReactNode }) { return <Link href={href} className={cn(base, BTN[variant], className)}>{children}</Link>; }
const field = "w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 text-sm text-zinc-100 placeholder:text-zinc-500 focus-visible:border-emerald-400";
export const Input = (p: InputHTMLAttributes<HTMLInputElement>) => <input {...p} className={cn(field, "h-10", p.className)} />;
export const Textarea = (p: TextareaHTMLAttributes<HTMLTextAreaElement>) => <textarea {...p} className={cn(field, "py-2 min-h-24", p.className)} />;
export const Select = (p: SelectHTMLAttributes<HTMLSelectElement>) => <select {...p} className={cn(field, "h-10", p.className)} />;
export const Label = (p: LabelHTMLAttributes<HTMLLabelElement>) => <label {...p} className={cn("block text-sm font-medium text-zinc-200 mb-1.5", p.className)} />;
export function Field({ label, htmlFor, hint, error, children }: { label: string; htmlFor: string; hint?: string; error?: string; children: ReactNode }) {
  return <div><Label htmlFor={htmlFor}>{label}</Label>{children}{hint && !error && <p className="mt-1 text-xs text-zinc-500">{hint}</p>}{error && <p role="alert" className="mt-1 text-xs text-red-400">{error}</p>}</div>;
}
export const Card = ({ className, ...p }: HTMLAttributes<HTMLDivElement>) => <div className={cn("rounded-xl border border-zinc-800 bg-[#101013]", className)} {...p} />;
export const Skeleton = ({ className }: { className?: string }) => <div aria-hidden className={cn("animate-pulse rounded-md bg-zinc-800/70", className)} />;
const TONES = { neutral: "border-zinc-700 text-zinc-300", free: "border-emerald-800 text-emerald-300", paid: "border-sky-800 text-sky-300", premium: "border-amber-700 text-amber-300", warn: "border-amber-800 text-amber-300", bad: "border-red-900 text-red-300", good: "border-emerald-800 text-emerald-300" } as const;
export const Badge = ({ tone = "neutral", className, ...p }: HTMLAttributes<HTMLSpanElement> & { tone?: keyof typeof TONES }) => <span className={cn("inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium", TONES[tone], className)} {...p} />;
export function Alert({ tone = "info", children, title }: { tone?: "info" | "error" | "success" | "warn"; children: ReactNode; title?: string }) {
  const c = { info: "border-zinc-700 bg-zinc-900/60 text-zinc-200", error: "border-red-900 bg-red-950/40 text-red-200", success: "border-emerald-900 bg-emerald-950/40 text-emerald-200", warn: "border-amber-900 bg-amber-950/40 text-amber-200" }[tone];
  return <div role={tone === "error" ? "alert" : "status"} className={cn("rounded-lg border px-4 py-3 text-sm", c)}>{title && <p className="font-medium mb-0.5">{title}</p>}{children}</div>;
}
export const PageTitle = ({ title, sub }: { title: string; sub?: string }) => <div className="mb-8"><h1 className="text-3xl font-semibold tracking-tight">{title}</h1>{sub && <p className="mt-2 max-w-2xl text-zinc-400">{sub}</p>}</div>;
export const Container = ({ className, ...p }: HTMLAttributes<HTMLDivElement>) => <div className={cn("mx-auto w-full max-w-6xl px-4 sm:px-6", className)} {...p} />;
