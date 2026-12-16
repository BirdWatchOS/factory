import { NotFound } from "~/components/not-found";

export default function RootNotFound() {
  return (
    <main className="flex min-h-dvh" id="main" tabIndex={-1}>
      <NotFound />
    </main>
  );
}
