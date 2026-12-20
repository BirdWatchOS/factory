import type { Metadata } from "next";

import { FilePage } from "~/features/files/file-page";

// The file page (features/files/file-page.tsx). One address ships in the build; any other file's
// page is built on its first visit and kept. The page itself is the same for every file: it loads
// the file in the browser, and the tab shows the file's name.
export function generateStaticParams() {
  return [{ id: "file" }];
}

export const metadata: Metadata = { title: "File · Factory" };

export default function Page() {
  return <FilePage />;
}
