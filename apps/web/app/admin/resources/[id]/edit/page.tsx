import type { Metadata } from "next";
import { PageTitle } from "@/components/ui/ui";
import { ResourceWizard } from "@/components/admin/ResourceWizard";
export const metadata: Metadata = { title: "Edit resource" };
export default async function Edit({ params }: { params: Promise<{ id: string }> }) { const { id } = await params; return <><PageTitle title="Edit resource" /><ResourceWizard resourceId={id} startStep={1} /></>; }
