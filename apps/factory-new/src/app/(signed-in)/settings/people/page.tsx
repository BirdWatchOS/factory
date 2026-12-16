import type { Metadata } from "next";

import { PeoplePage } from "./people-page";

export const metadata: Metadata = { title: "People · Settings · Factory" };

export default function Page() {
  return <PeoplePage />;
}
