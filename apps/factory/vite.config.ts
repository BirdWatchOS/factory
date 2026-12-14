import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import react from "@vitejs/plugin-react";
import { nitro } from "nitro/vite";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import { viteStaticCopy } from "vite-plugin-static-copy";
import { workflow } from "workflow/vite";

export default defineConfig({
  server: { port: 3000 },
  resolve: {
    tsconfigPaths: true,
    // See src/lib/shiki-wasm-stub.ts.
    alias: [
      {
        find: /^shiki\/wasm$/,
        replacement: fileURLToPath(new URL("./src/lib/shiki-wasm-stub.ts", import.meta.url)),
      },
    ],
  },
  // Workflow goes first, so its "use workflow" and "use step" transforms run before any other
  // plugin reads the file (src/workflows/). React Compiler on, as T3 Code builds its copies
  // (docs/webapp/styling.md). The React plugin goes after TanStack Start. Nitro writes Vercel's
  // build output when it builds on Vercel.
  // The emoji picker's data (emojibase-data, English) is served from our own origin at
  // /emojibase/en/*.json, so no public CDN is called at run time (D73, components/emoji-picker.tsx).
  plugins: [
    workflow(),
    tailwindcss(),
    tanstackStart(),
    // The workflow step bundle (built by the workflow plugin with esbuild) loads zod with a
    // runtime require from @vercel/sandbox's dependencies, so Nitro must copy zod into the server
    // output; without it every server request fails with "Cannot find module 'zod'".
    nitro({ traceDeps: ["zod"] }),
    react({ compiler: true }),
    viteStaticCopy({
      targets: [
        {
          src: [
            "node_modules/emojibase-data/en/data.json",
            "node_modules/emojibase-data/en/messages.json",
          ],
          dest: "emojibase/en",
          rename: { stripBase: true },
        },
      ],
    }),
  ],
  ssr: { noExternal: ["@convex-dev/better-auth"] },
});
