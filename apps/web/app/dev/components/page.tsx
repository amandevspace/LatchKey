import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Container, PageTitle } from "@/components/ui/ui";
import { DemoResourceCard, ResourceGridSkeleton } from "@/components/resources/placeholders";
import { ResourceEmptyState } from "@/components/resources/ResourceEmptyState";

export const metadata: Metadata = { title: "Layout demo", robots: { index: false, follow: false } };
/** Development-only layout check. Returns 404 in production, is noindex, and is never in the sitemap. The cards here are NOT products. */
export default function Demo() {
  if (process.env.NODE_ENV === "production") notFound();
  return <Container className="py-12"><PageTitle title="Layout demo" sub="Skeletons and clearly labeled demonstration cards for checking the design. These are not database records." />
    <h2 className="mb-4 font-medium">Loading skeletons</h2><ResourceGridSkeleton count={3} /><h2 className="mb-4 mt-12 font-medium">Demonstration cards</h2>
    <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3"><DemoResourceCard title="Example component" /><DemoResourceCard title="Example section" /><DemoResourceCard title="Example effect" /></div>
    <h2 className="mb-4 mt-12 font-medium">Empty state</h2><ResourceEmptyState title="No resources published yet">New resources appear here automatically as soon as they are published.</ResourceEmptyState></Container>;
}
