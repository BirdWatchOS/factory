import type { Metadata } from "next";

import { TokensPage } from "./tokens-page";

export const metadata: Metadata = { title: "Personal tokens · Settings · Factory" };

export default function Page() {
  return <TokensPage />;
}
