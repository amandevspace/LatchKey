"use client";
import { Button, Container } from "@/components/ui/ui";
export default function Error({ reset }: { error: Error; reset: () => void }) { return <Container className="py-24 text-center"><h1 className="text-2xl font-semibold">Something went wrong</h1><p className="mt-2 text-zinc-400">We could not load this page. Try again in a moment.</p><div className="mt-6"><Button onClick={reset}>Try again</Button></div></Container>; }
