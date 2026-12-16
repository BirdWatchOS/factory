"use client";
import { RouteError } from "~/components/route-error";

export default function AppError({ error, retry }: { error: unknown; retry: () => void }) {
  return (
    <main className="flex min-h-dvh" id="main" tabIndex={-1}>
      <RouteError error={error} retry={retry} />
    </main>
  );
}
