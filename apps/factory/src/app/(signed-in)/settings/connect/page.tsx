import type { Metadata } from "next";

import { ConnectPage } from "./connect-page";

export const metadata: Metadata = { title: "Connect an agent · Settings · Factory" };

export default function Page() {
  return <ConnectPage />;
}
