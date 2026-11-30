import type { Metadata } from "next";
import { Alert, Container, PageTitle } from "@/components/ui/ui";
export const metadata: Metadata = { title: "Privacy policy", robots: { index: false } };
export default function Page() {
  return <Container className="max-w-3xl py-12"><PageTitle title="Privacy policy" /><Alert tone="warn" title="Draft placeholder">This page is a placeholder. The owner must replace it with an approved, legally reviewed Privacy policy before launch. Nothing here is legal advice.</Alert></Container>;
}
