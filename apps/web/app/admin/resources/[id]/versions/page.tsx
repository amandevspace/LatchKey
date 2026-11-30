import type { Metadata } from "next";
import { PageTitle } from "@/components/ui/ui";
import { ResourceWizard } from "@/components/admin/ResourceWizard";
export const metadata: Metadata = { title: "Versions" };
export default async function Versions({ params }: { params: Promise<{ id: string }> }) { const { id } = await params; return <><PageTitle title="Versions" sub="Each upload is an immutable version. Published versions can never change: release a new one instead." /><ResourceWizard resourceId={id} startStep={2} /></>; }
