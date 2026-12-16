import type { Metadata } from "next";

import { ServiceKeysPage } from "./service-keys-page";

export const metadata: Metadata = { title: "Service keys · Settings · Factory" };

export default function Page() {
  return <ServiceKeysPage />;
}
