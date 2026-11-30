import type { Metadata } from "next";
import { Alert, Container, PageTitle } from "@/components/ui/ui";
export const metadata: Metadata = { title: "Terms of service", robots: { index: false } };
export default function Page() {
  return <Container className="max-w-3xl py-12"><PageTitle title="Terms of service" /><Alert tone="warn" title="Draft placeholder">This page is a placeholder. The owner must replace it with an approved, legally reviewed Terms of service before launch. Nothing here is legal advice.</Alert></Container>;
}
