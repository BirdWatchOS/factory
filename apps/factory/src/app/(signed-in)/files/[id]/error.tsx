"use client";
import { RouteError } from "~/components/route-error";

export default function FileError({ error, retry }: { error: unknown; retry: () => void }) {
  return <RouteError error={error} retry={retry} />;
}
