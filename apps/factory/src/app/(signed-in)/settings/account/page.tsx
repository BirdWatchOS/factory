import type { Metadata } from "next";

import { AccountPage } from "./account-page";

export const metadata: Metadata = { title: "Account · Settings · Factory" };

export default function Page() {
  return <AccountPage />;
}
