// A PDF on the file page, in the browser's own PDF viewer: an <iframe> whose address is a fresh
// S3 link from ?link=1 (the file is served from S3's host, never the app's). The frame gets one
// link and keeps it: giving it a new address would load the PDF again, lose the reader's page,
// and, in a browser that downloads PDFs instead of showing them, download the file again. A link
// lasts 5 minutes, which is only how long the frame has to start loading it. If fetching the link
// fails, it is tried again every 10 seconds until one arrives.
//
// The frame can't tell the page whether the PDF showed: S3's host is not the app's, and S3's
// error page loads like any other. So the line over the frame always offers Reload, which fetches
// a fresh link and loads the frame again (for an expired link restored by Back, or a large PDF
// whose later parts the viewer fetched too late), opening the PDF in a new tab through the session
// file route, which signs a fresh link each time, and Download. Some browsers don't show a PDF
// inside a page (Chrome on Android, for one); those have the new tab and Download.
import { Skeleton } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/skeleton";
import { useEffect, useState } from "react";

import { downloadUrl, fetchFileLink, type FileLink, type FileView, originalUrl } from "./file-urls";

/** A failed fetch is tried again after this long. */
export const RETRY_MS = 10_000;

/**
 * Fetches one fresh link to a file, trying again every 10 seconds until one arrives. `onLink`
 * gets the link; `onError` the first failure. Returns stop.
 */
export function fetchLinkOnce(
  id: string,
  onLink: (link: FileLink) => void,
  onError: (error: unknown) => void = () => undefined,
  fetchLink: (id: string, signal: AbortSignal) => Promise<FileLink> = fetchFileLink,
): () => void {
  const abort = new AbortController();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let failed = false;
  const attempt = () => {
    fetchLink(id, abort.signal).then(
      (link) => {
        if (!abort.signal.aborted) onLink(link);
      },
      (error: unknown) => {
        if (abort.signal.aborted) return;
        if (!failed) onError(error);
        failed = true;
        timer = setTimeout(attempt, RETRY_MS);
      },
    );
  };
  attempt();
  return () => {
    abort.abort();
    if (timer !== null) clearTimeout(timer);
  };
}

/** The frame, or its loading and failed states. Reload mounts a new one, with a fresh link. */
function Frame({ file }: { file: Pick<FileView, "id" | "name"> }) {
  const [link, setLink] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(
    () =>
      fetchLinkOnce(
        file.id,
        (fresh) => {
          setFailed(false);
          setLink(fresh.url);
        },
        () => setFailed(true),
      ),
    [file.id],
  );

  if (link) {
    return (
      // oxlint-disable-next-line react/iframe-missing-sandbox -- Chrome's PDF viewer doesn't run in a sandboxed frame, and the frame shows S3's host, never the app's.
      <iframe
        className="min-h-96 w-full flex-1 rounded-lg border border-border/80 bg-muted"
        data-pdf-frame=""
        referrerPolicy="no-referrer"
        src={link}
        title={`PDF ${file.name}`}
      />
    );
  }
  if (failed) {
    return (
      <div
        className="flex min-h-96 w-full flex-1 items-center justify-center rounded-lg border border-border/80 bg-card text-sm text-muted-foreground"
        role="status"
      >
        The PDF couldn't load. Trying again…
      </div>
    );
  }
  return <Skeleton aria-busy="true" className="min-h-96 w-full flex-1" />;
}

export function PdfFrame({ file }: { file: Pick<FileView, "id" | "name"> }) {
  // Counts Reload presses: each one mounts a new frame, which fetches a fresh link.
  const [loads, setLoads] = useState(0);
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-1.5">
      <p className="text-xs text-muted-foreground">
        PDF not showing?{" "}
        <button
          className="cursor-pointer underline underline-offset-2"
          data-pdf-reload=""
          onClick={() => setLoads(loads + 1)}
          type="button"
        >
          Reload it
        </button>
        ,{" "}
        <a
          className="underline underline-offset-2"
          href={originalUrl(file.id)}
          rel="noopener"
          target="_blank"
        >
          open it in a new tab
        </a>{" "}
        or{" "}
        <a
          className="underline underline-offset-2"
          download={file.name}
          href={downloadUrl(file.id)}
        >
          download it
        </a>
        .
      </p>
      <Frame file={file} key={`${file.id}:${loads}`} />
    </div>
  );
}
