import type { NextConfig } from "next";
import { withWorkflow } from "workflow/next";

import { settingsRedirects } from "./src/features/settings/paths.ts";

// Factory's web app on Next.js. The pages are static: built once, served from the CDN, and filled
// in by the browser with requests to the app's own API under /api (src/app/api/). The root
// layout's ensureStatic makes the build fail if a page starts rendering per request.
const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  // As T3 Code builds its copies (docs/webapp/styling.md).
  reactCompiler: true,
  // The workspace packages ship TypeScript source.
  transpilePackages: [
    "@birdwatch/factory-backend",
    "@birdwatch/factory-harness-provider",
    "@birdwatch/factory-ui",
  ],
  env: {
    // Names this build, so a tab reloads at most once for a deploy (src/lib/chunk-reload.ts).
    NEXT_PUBLIC_BUILD_ID:
      process.env.VERCEL_DEPLOYMENT_ID ?? process.env.VERCEL_GIT_COMMIT_SHA ?? "local",
  },
  turbopack: {
    rules: {
      "*.css": { loaders: ["@tailwindcss/turbopack"], as: "*.css" },
    },
    // See src/lib/shiki-wasm-stub.ts.
    resolveAlias: { "shiki/wasm": "./src/lib/shiki-wasm-stub.ts" },
  },
  async redirects() {
    return [{ source: "/", destination: "/board", permanent: false }, ...settingsRedirects()];
  },
};

// Builds the chat's workflows (src/workflows/, "use workflow" and "use step") and serves them.
export default withWorkflow(nextConfig);
