import { createFileRoute } from "@tanstack/react-router";

import { servePage } from "~/lib/code-page";

// T3 Code's web app at /code (docs/code/README.md). Every page load comes here first; the page
// itself is in lib/code-page.ts.
export const Route = createFileRoute("/code/$")({
  server: {
    handlers: {
      GET: ({ request }) => servePage(request),
    },
  },
});
