import { cn } from "@/lib/cn";
import { Badge, Card, Skeleton } from "@/components/ui/ui";

/** Neutral artwork shown when a resource has no uploaded thumbnail. It is decoration, not a product image. */
export function ResourceThumbnailPlaceholder({ type, className }: { type: string; className?: string }) {
  return (
    <div role="img" aria-label={`No thumbnail uploaded (${type})`} className={cn("relative flex aspect-[16/10] w-full items-center justify-center overflow-hidden bg-gradient-to-br from-zinc-900 to-zinc-950", className)}>
      <svg aria-hidden viewBox="0 0 160 100" className="absolute inset-0 h-full w-full opacity-40"><defs><pattern id="g" width="16" height="16" patternUnits="userSpaceOnUse"><path d="M16 0H0V16" fill="none" stroke="#3f3f46" strokeWidth=".5" /></pattern></defs><rect width="160" height="100" fill="url(#g)" /></svg>
      <span className="relative rounded-md border border-zinc-700 bg-zinc-950/80 px-2 py-1 font-mono text-xs text-zinc-400">{type}</span>
    </div>
  );
}
export function ResourceCardSkeleton() {
  return <Card className="overflow-hidden" aria-hidden><Skeleton className="aspect-[16/10] w-full rounded-none" /><div className="space-y-3 p-4"><Skeleton className="h-5 w-2/3" /><Skeleton className="h-4 w-full" /><Skeleton className="h-4 w-4/5" /><div className="flex gap-2 pt-1"><Skeleton className="h-5 w-14" /><Skeleton className="h-5 w-14" /></div></div></Card>;
}
export const ResourceGridSkeleton = ({ count = 6 }: { count?: number }) => <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3" aria-busy>{Array.from({ length: count }, (_, i) => <ResourceCardSkeleton key={i} />)}</div>;
/** Used ONLY on the development layout page. It is not a database record, has no link, no download and no price. */
export function DemoResourceCard({ title }: { title: string }) {
  return <Card className="overflow-hidden border-dashed" aria-label="Layout demonstration, not a product"><ResourceThumbnailPlaceholder type="demo" /><div className="space-y-2 p-4"><div className="flex items-center justify-between gap-2"><h3 className="font-medium">{title}</h3><Badge tone="warn">Layout demo</Badge></div><p className="text-sm text-zinc-500">This card exists only to test the layout. It is not a product and cannot be downloaded or purchased.</p></div></Card>;
}
