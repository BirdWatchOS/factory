import type { NextConfig } from "next";
import { withWorkflow } from "workflow/next";

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  partialPrefetching: true,
};

// Workflow SDK (D3): enables the "use workflow" and "use step" directives. docs/server/README.md.
export default withWorkflow(nextConfig);
