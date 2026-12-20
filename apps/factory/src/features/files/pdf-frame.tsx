// A PDF on the file page, in the browser's own PDF viewer: an <iframe> whose address is a fresh
// S3 link from ?link=1 (the file is served from S3's host, never the app's). A link lasts 5
// minutes, so a fresh one is fetched 30 seconds before the current one ends, until the frame has
// loaded the PDF. After that the frame keeps what it loaded: giving it a new address would load
// the PDF again and lose the reader's page. Reloading the file page always starts with a fresh
// link, so the page's own address never expires.
//
// Some browsers don't show a PDF inside a page (Chrome on Android, for one). The line over the
// frame opens the PDF in a new tab through the session file route, which signs a fresh link each
// time.
import { Skeleton } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/skeleton";
import { useEffect, useState } from "react";

import { downloadUrl, fetchFileLink, type FileLink, type FileView, originalUrl } from "./file-urls";

/** A new link is fetched this long before the current one ends. */
export const REFRESH_BEFORE_MS = 30_000;
/** Never sooner than this, whatever the clocks say, so a wrong clock can't cause a burst. */
export const MIN_REFRESH_MS = 60_000;
/** A failed fetch is tried again after this long. */
export const RETRY_MS = 10_000;

/** How long to wait before fetching the next link. */
export function linkRefreshDelay(expiresAt: number, now: number): number {
  return Math.max(MIN_REFRESH_MS, expiresAt - REFRESH_BEFORE_MS - now);
}

/**
 * Keeps a fresh link to a file: fetches one now, then the next one 30 seconds before each ends.
 * `onLink` gets each link; `onError` the first failure (it keeps trying). Returns stop.
 */
export function keepLinkFresh(
  id: string,
  onLink: (link: FileLink) => void,
  onError: (error: unknown) => void = () => undefined,
  fetchLink: (id: string, signal: AbortSignal) => Promise<FileLink> = fetchFileLink,
  now: () => number = Date.now,
): () => void {
  const abort = new AbortController();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let failed = false;
  const next = () => {
    fetchLink(id, abort.signal).then(
      (link) => {
        if (abort.signal.aborted) return;
        failed = false;
        onLink(link);
        timer = setTimeout(next, linkRefreshDelay(link.expiresAt, now()));
      },
      (error: unknown) => {
        if (abort.signal.aborted) return;
        if (!failed) onError(error);
        failed = true;
        timer = setTimeout(next, RETRY_MS);
      },
    );
  };
  next();
  return () => {
    abort.abort();
    if (timer !== null) clearTimeout(timer);
  };
}

export function PdfFrame({ file }: { file: Pick<FileView, "id" | "name"> }) {
  const [link, setLink] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (loaded) return;
    return keepLinkFresh(
      file.id,
      (fresh) => {
        setFailed(false);
        setLink(fresh.url);
      },
      () => setFailed(true),
    );
  }, [file.id, loaded]);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-1.5">
      <p className="text-xs text-muted-foreground">
        PDF not showing?{" "}
        <a
          className="underline underline-offset-2"
          href={originalUrl(file.id)}
          rel="noopener"
          target="_blank"
        >
          Open it in a new tab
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
      {link ? (
        // oxlint-disable-next-line react/iframe-missing-sandbox -- Chrome's PDF viewer doesn't run in a sandboxed frame, and the frame shows S3's host, never the app's.
        <iframe
          className="min-h-96 w-full flex-1 rounded-lg border border-border/80 bg-muted"
          data-pdf-frame=""
          onLoad={() => setLoaded(true)}
          referrerPolicy="no-referrer"
          src={link}
          title={`PDF ${file.name}`}
        />
      ) : failed ? (
        <div
          className="flex min-h-96 w-full flex-1 items-center justify-center rounded-lg border border-border/80 bg-card text-sm text-muted-foreground"
          role="status"
        >
          The PDF couldn't load. Trying again…
        </div>
      ) : (
        <Skeleton aria-busy="true" className="min-h-96 w-full flex-1" />
      )}
    </div>
  );
}
