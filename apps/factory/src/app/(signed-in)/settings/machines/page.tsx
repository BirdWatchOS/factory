import type { Metadata } from "next";

import { MachinesPage } from "./machines-page";

export const metadata: Metadata = { title: "Machines · Settings · Factory" };

export default function Page() {
  return <MachinesPage />;
}
