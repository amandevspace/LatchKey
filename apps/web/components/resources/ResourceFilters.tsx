"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, Input, Select } from "@/components/ui/ui";
import { RESOURCE_TYPES, ACCESS_TYPES } from "@latchkey/shared";

export interface FilterValues { q?: string; category?: string; type?: string; access?: string; sort?: string }
/** Search and filters. State lives in the URL, so every filtered view is shareable and server-rendered. */
export function ResourceFilters({ values, categories }: { values: FilterValues; categories: { slug: string; name: string }[] }) {
  const router = useRouter(), [q, setQ] = useState(values.q ?? "");
  const go = (next: FilterValues) => { const p = new URLSearchParams(); for (const [k, v] of Object.entries({ ...values, q, ...next })) if (v) p.set(k, v); router.push(`/resources${p.size ? `?${p}` : ""}`); };
  return (
    <form role="search" aria-label="Search and filter resources" onSubmit={(e) => { e.preventDefault(); go({ q }); }} className="mb-8 grid gap-3 sm:grid-cols-2 lg:grid-cols-[2fr_1fr_1fr_1fr_1fr_auto]">
      <Input type="search" aria-label="Search resources" placeholder="Search by name, tag or description" value={q} onChange={(e) => setQ(e.target.value)} maxLength={80} />
      <Select aria-label="Category" value={values.category ?? ""} onChange={(e) => go({ category: e.target.value })}><option value="">All categories</option>{categories.map((c) => <option key={c.slug} value={c.slug}>{c.name}</option>)}</Select>
      <Select aria-label="Resource type" value={values.type ?? ""} onChange={(e) => go({ type: e.target.value })}><option value="">All types</option>{RESOURCE_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}</Select>
      <Select aria-label="Access" value={values.access ?? ""} onChange={(e) => go({ access: e.target.value })}><option value="">Any access</option>{ACCESS_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}</Select>
      <Select aria-label="Sort" value={values.sort ?? "new"} onChange={(e) => go({ sort: e.target.value })}><option value="new">Newest</option><option value="title">Name</option></Select>
      <Button type="submit" variant="outline">Search</Button>
    </form>
  );
}
