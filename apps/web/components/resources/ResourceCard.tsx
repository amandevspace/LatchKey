import Link from "next/link";
import { Badge, Card } from "@/components/ui/ui";
import { money, type Card as C } from "@/lib/types";
import { ResourceThumbnailPlaceholder } from "./placeholders";

export function ResourceAccessBadge({ accessType, priceMinor, currency }: { accessType: C["accessType"]; priceMinor: number; currency: string }) {
  if (accessType === "free") return <Badge tone="free">Free</Badge>;
  if (accessType === "paid") return <Badge tone="paid">{money(priceMinor, currency)}</Badge>;
  return <Badge tone="premium">Premium{priceMinor > 0 ? ` or ${money(priceMinor, currency)}` : ""}</Badge>;
}
export function ResourceCard({ r }: { r: C }) {
  return (
    <Card className="group overflow-hidden transition-colors hover:border-zinc-600">
      <Link href={`/resources/${r.slug}`} className="block focus-visible:outline-offset-[-2px]">
        {r.thumbnailUrl ? <img src={r.thumbnailUrl} alt="" loading="lazy" className="aspect-[16/10] w-full object-cover" /> : <ResourceThumbnailPlaceholder type={r.resourceType} />}
        <div className="space-y-3 p-4">
          <div className="flex items-start justify-between gap-3"><h3 className="font-medium leading-snug group-hover:text-emerald-300">{r.title}</h3><ResourceAccessBadge accessType={r.accessType} priceMinor={r.priceMinor} currency={r.currency} /></div>
          <p className="line-clamp-2 text-sm text-zinc-400">{r.shortDescription}</p>
          <div className="flex flex-wrap items-center gap-1.5 text-xs text-zinc-500">
            <span className="font-mono">{r.resourceType}</span><span aria-hidden>·</span><span>{r.framework}</span>{r.category && <><span aria-hidden>·</span><span>{r.category.name}</span></>}{r.latestVersion && <><span aria-hidden>·</span><span className="font-mono">v{r.latestVersion}</span></>}
          </div>
          {r.tags.length > 0 && <div className="flex flex-wrap gap-1.5">{r.tags.slice(0, 4).map((t) => <Badge key={t.slug}>{t.name}</Badge>)}</div>}
        </div>
      </Link>
    </Card>
  );
}
export const ResourceGrid = ({ items }: { items: C[] }) => <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">{items.map((r) => <ResourceCard key={r.id} r={r} />)}</div>;
