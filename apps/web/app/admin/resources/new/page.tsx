import type { Metadata } from "next";
import { PageTitle } from "@/components/ui/ui";
import { ResourceWizard } from "@/components/admin/ResourceWizard";
export const metadata: Metadata = { title: "New resource" };
export default function New() { return <><PageTitle title="New resource" sub="Describe the resource, upload your package, record its provenance, then review. Nothing is public until you publish." /><ResourceWizard /></>; }
