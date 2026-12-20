# Web app code guide

This guide covers the web app in `apps/factory` and the shared UI in `packages/ui` (D60).
See [09 · Web app and clients](../design/09-webapp.md) for the design.

**Decided (D69, D73).** The board is Factory's first version and uses T3 Code's look.

**Decided (D81–D83, D85, D86).** Channels show titled threads in Slack-style timelines.
Tasks belong to the board. Tasks and threads can link to each other, and threads can
link to other threads. Thread and task chats open at the latest reply or the unread
**New** line.

**Proposed ([P109](../design/decisions.md#p109)).** The layout covers topic cards,
thread and task panels, and the New thread dialog.

## Where things stand

| Part           | Today                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/factory` | The static Next.js web app (D67, D141), where new screens go. It holds the board: the app shell, channels as timelines of topic cards (D86), chat, standalone tasks, shared Linked section, activity, the inbox, settings and the sign-in pages. It also holds the chat at `/chat` (D123). TanStack Query manages reads and optimistic updates (Decided, D72). Upstash Realtime delivers live updates (Decided, D127). It uses the T3 Code copies (the sidebar, the composer pieces and the primitives), the owned toast and message scroller, and `markdown.tsx`. Its theme and host CSS are in `apps/factory/src/styles/` (see [styling.md](./styling.md)). How it is organized is [below](#how-the-web-app-is-organized). |
| `packages/ui`  | All shared UI code: copies from T3 Code, owned copies of shadcn/ui and coss ui components, our `Markdown` component (`src/components/markdown.tsx`), stand-ins, one stylesheet, and the UI libraries, pinned.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |

`pnpm typecheck` and `pnpm check` cover `packages/ui` and `apps/factory`.
The app's typecheck runs the harness embed, `next typegen` and `tsc --noEmit`.
The build runs the harness embed, copies the [emoji data](./libraries.md#emoji-picker-frimousse)
and runs `next build`. Lint and format skip `.next/` and `next-env.d.ts`.

A change goes to the dev environment, `https://dev.factory.birdwatch.com`
(Decided, D75), and is checked there before it goes to production at
`https://factory.birdwatch.com/board`.

## How the web app is organized

Paths are under `apps/factory/src/`.

| Folder        | What is in it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `app/`        | Next.js App Router (D141). The root `layout.tsx` sets up the static page and `providers.tsx` holds the shared providers. Page folders have a `page.tsx`. The board, Settings and chat are in `(signed-in)/`. The `route.ts` files under `api/` and `mcp/` serve requests. See the [route handlers](../design/09-webapp.md#pages-and-api).                                                                                                                                                                                                                                                                                                                                                                                             |
| `server/`     | Handlers for board reads and writes (`rpc.ts`), sign-in status and the live update namespace (`session.ts`), the chat API (`chat-api.ts`), the machines API (`machines-api.ts`) and scheduled jobs (`scheduled-job.ts`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `shell/`      | The board's frame: the sidebar, the top bar's back and forward buttons, the panel buttons fixed at the window's top right (Decided, D79), the right panel, the quick switcher (Mod+K), the keyboard shortcuts, and the dialogs and panels that load the first time they open (`lazy-dialogs.ts`).                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `features/`   | One folder per area: `chat` (the channel timeline of topic cards in `chat/timeline/`, the New thread dialog, message rows, thread panel, composer), `tasks` (list, task panel, New task dialog), `links` (the Linked section shared by thread and task panels and its picker). `files` shows the files a message carries (see [Files in messages](#files-in-messages)). `channels` keeps settings, members, Browse channels, Details, Join and the posting gate (`post-gate.ts`); the other areas are `activity`, `inbox`, `search`, `settings`, `auth`, `harness-chat` (the chat at `/chat`, D123) and `machines` (Settings → Machines, D138).                                                                                       |
| `data/`       | The data layer. `queries.ts` holds shared queries such as `q.me()` and `q.sidebar(board)`. `board-query.ts` builds their TanStack Query options. `call.ts` posts to `/api/rpc` and sends writes in order. `retry.ts` makes a rate-limited read wait the server's `retryAfter`. `mutations.ts`, `writes.ts`, `local-store.ts` and `optimistic.ts` apply optimistic changes and undo them if a write fails. `read-state.ts` marks channels, threads and the inbox read. `live-updates.tsx` listens for changes and `connection.ts` reports when it is reconnecting.                                                                                                                                                                     |
| `components/` | Shared pieces: `Page` (the one top bar every page uses), `PageHeading` (the title and count line that open Tasks, Inbox and Activity), `Avatar`, `ActorName`, `MessageText`, the time, task-state and label components, `ConfirmDialog`, `CopyButton`, `EmojiPicker`, the pickers, `ErrorState` (a load error with Try again and its reference), and the error and not-found screens.                                                                                                                                                                                                                                                                                                                                                 |
| `lib/`        | Small modules for typed references to public backend functions (`api.ts`), the auth client, the session and UI cookies (`session.ts`), the theme (`theme.ts`) and the inline script that sets it before the first paint (`theme-script.ts`), time formatting (`time.ts`), item labels such as "Task #36" (`item-label.ts`), `Link`, `useNavigate`, `useSearch` and pending navigation state (`router.tsx`), the reload after a stale deploy (`chunk-reload.ts`), and the board's MCP server (`mcp.ts`, tested in `mcp.test.ts`; `parity.test.ts` runs each covered tool and its HTTP route against a test board).                                                                                                                     |
| `harness/`    | The chat's server helpers (D123): `redis.ts` (the session's events in Upstash Redis), `sandbox.ts` (finding or creating the session's Vercel Sandbox, starting the runner in it, keeping the sandbox up while the runner works, and stopping it), `chat-request.ts` (reading the chat API's requests) and `api-types.ts` (the chat API's JSON shapes, shared with the pages). `hosts.ts` names a session's host. `machine-request.ts` and `machine-api-types.ts` read the machines API's requests and hold its JSON shapes. `machines/` holds the machine provider calls, bringing a machine up, the machine's Redis keys and the backstop job. See [16](../design/16-harness-sandbox.md) and [17](../design/17-harness-machines.md). |
| `workflows/`  | `chat-turn.ts`: the Vercel Workflow that runs one chat turn and then, on a sandbox, the idle stop, and `turn-check.ts`: the decisions of its heartbeat check and of the idle stop, kept pure for tests (D123, D124). `machine-start.ts` starts the runner on a machine, and `machine-check.ts` holds its decisions (D133).                                                                                                                                                                                                                                                                                                                                                                                                            |
| `styles/`     | `app.css` imports Tailwind, the fonts, `theme.css` (T3 Code's palette and geometry, D73) and `chat.css` (the timeline, message text and composer styles).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |

Rules for data:

- **Reads** use `boardQuery` options from `data/queries.ts` or a feature's `queries.ts`, read
  with TanStack Query in the browser. Start requests with `usePrefetchQuery` and read the
  results with `useSuspenseQuery`. Use `useQuery` when arguments change on the page.
  The channel timeline uses `useChannelPages` in
  `features/chat/timeline/use-channel-pages.ts`. It calls `q.timeline` for 50 roots per page,
  newest first (`board.threads` with `order: "posted"`), and passes `older` as `before` to load
  another page. It shows the roots oldest first. The thread panel uses `useThreadPages` in
  `features/chat/thread/use-thread-pages.ts`, with its rules in `thread-pages-model.ts`. It reads
  `q.thread` (the newest 200 replies) and `q.threadPage` (`before`, `after` or `around` a
  message), and keeps one window of pages that grows both ways as you scroll. A page loads only
  when you scroll toward an edge of the shown replies and come within 800px of it, once per
  approach (`watchEdges`), so a panel left alone loads nothing. An approach made while a shown
  page is still loading waits, and loads its page once that one lands. A failed edge page shows
  a **Try again** row, and the next scroll toward that edge asks again (`reopenEdge`). Once you
  settle, the list renders three pages, or four while the screen sits across two: a page far
  off the other side stops showing but stays in the window with its cursor and data, and shows
  again when you scroll back (`growWindow`, `trimWindow`).
  At the newest page, no reply leaves the window as new ones arrive: fill pages (`after` the last
  reply above) close the gap the newest page leaves, about one per 200 new replies. The link picker uses `linkQueries.recentThreads`
  in `features/links/queries.ts` to suggest up to 20 roots in activity order.
- **Writes** use `useBoardMutation` with an optimistic update when the screen can show the
  change at once (Decided, D72). Use `useBoardAction` for actions and `isPending` to show that
  the request is still running. After the last pending write answers, the cache refreshes.
- **Live updates** refresh active backend queries when another tab's write changes a board or
  the people channel (Decided, D127, Proposed, P127). The data layer marks the other backend
  queries for a fetch when next shown.
- The browser asks `GET /api/session` for sign-in status and the live update namespace.
  The server reads the Better Auth session from the cookies on each board API request.
  The browser reads the UI cookies itself.

`pnpm --filter @birdwatch/factory-app test` runs the harness embed, then Vitest over the
pure helpers (the optimistic updates, the timeline model, the task list, search highlighting
and the as-you-type prefix, time and more), the MCP server through the official MCP client, and
the parity test, which runs the backend on PGlite (Postgres in memory) and checks each covered MCP
tool against its HTTP route.

## Pages

| Page                               | What it covers                                                                                       |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------- |
| [packages-ui.md](./packages-ui.md) | Every folder and file group in `packages/ui`: where it came from, who may edit it, how to change it. |
| [libraries.md](./libraries.md)     | The web app's npm libraries, their licenses, and how to use them.                                    |
| [styling.md](./styling.md)         | What the host app's CSS must provide: Tailwind setup, theme variables, utilities, React Compiler.    |
| [screens.md](./screens.md)         | The board screens and the UI pieces available for proposed session screens.                          |

## Three kinds of code in `packages/ui`

| Kind                                            | Where                                                           | How it changes                                                          | Rule                                                                                             |
| ----------------------------------------------- | --------------------------------------------------------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| **Vendored** from T3 Code (D7, D51, D60)        | `src/vendor/t3code/`                                            | Only through `pnpm upstream`. Pull upstream changes with a 3-way merge. | Do not hand-edit. Wrap instead. A needed edit is recorded in `vendor/t3code/NOTES.md`.           |
| **Owned copy** from shadcn/ui and coss ui (D58) | `src/components/`, `src/styles/`                                | We maintain these copies directly.                                      | Edit freely. Record each edit in `src/components/NOTES.md`. Keep the header and `LICENSES.md`.   |
| **Ours**                                        | `src/lib/` (stand-ins), `src/components/markdown.tsx`, new code | Normal code.                                                            | Code we write after an idea from another project links it: `// After <repo>@<sha> <path>` (D59). |

## Board code

- The board shell is in `apps/factory/src/app/(signed-in)/board/[board]/`. The static page
  loads its data and renders the shell in the browser (Decided, D141).
- The theme: T3 Code's palette and geometry, written as our own CSS (Decided, D73), with the
  variables the T3 Code copies read, in `apps/factory/src/styles/`. See [styling.md](./styling.md).
- The data layer uses TanStack Query for reads and optimistic updates (Decided, D72).
- The board's screens: see [screens.md](./screens.md#board-screens-built).
- `packages/ui/src/components/markdown.tsx`: Streamdown with the hardened config (Decided, D58).
  See [libraries.md](./libraries.md#streamdown-markdown).

## Files in messages

**Proposed ([P144](../design/decisions.md#p144)).** A message's files show under its text, from
`apps/factory/src/features/files/`. People attach files from the message box, the message editor
and the New thread and New task dialogs; agents attach them through the board's API and MCP
server. The plan is [Files and uploads](../plans/board/12-completeness.md#files-and-uploads).

| File                                                       | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `attachment-list.tsx`, `attachments.ts`                    | The files under a message, between its text and its labels and outside "Show more": images as one group, then video, audio, PDF, text and other files, each in attached order. The one switch on the malware scan's state (`scan`); while scanning is off, every file shows as usual.                                                                                                                                                                                                                     |
| `layout.ts`                                                | The boxes, as pure maths: one image at its real shape (at most 480 × 360 px and never past its own pixels, 4:3 while the size is unknown) in a box at least 48 × 48 px, where a tiny or very thin image sits in the middle; and 2–10 images in justified rows (`justifiedRows`: 2–4 images 120–240 px high, 5–10 images 120–160 px), none cropped and none hidden, each tile at least 48 px wide. Every box has its final size before a pixel loads, so nothing moves.                                    |
| `image-attachment.tsx`, `image-rows.tsx`, `placeholder.ts` | Image tiles: the ThumbHash placeholder (`thumbhash` in the browser), then the preview (`/api/files/<id>?preview=1`) fading in; the original after 2 s when the preview is slow, kept on screen until the preview has loaded over it; animated images playing in view up to 5 MB; transparent images on a light backing in dark mode. Each tile opens the viewer.                                                                                                                                          |
| `media-viewer.tsx`, `media-viewer-store.ts`                | The full-screen viewer: one lazily loaded host in the board shell (`shell/lazy-dialogs.ts`), opened through a zustand store. The copied media dialog and buttons, zoom with `react-zoom-pan-pinch`, keys (← → + = - 0 Esc), swipes at phone width, and focus back on the tile that opened it. While a preview is still being made and the original can't stand in, it shows the placeholder with a spinner; the page's refetch brings the preview in (`syncViewerFiles`).                                 |
| `video-attachment.tsx`, `audio-attachment.tsx`             | The browser's own players. A video's box has its real shape (16:9 when unknown) and its length; it loads its first frame near the viewport (the copied `prepareVideoFirstFrame`). An expired link (an error a minute or more after the media first loaded or played) is asked for again, up to 3 times. When the browser can't play a file, a HEAD request to the route tells a file it can't decode from one that is gone; the message shows inside the video's box or the audio card, so nothing moves. |
| `text-preview.tsx`                                         | Text files: a card whose body is reserved from the stored line count (at most 12 lines), then the first 64 KB read from S3 by range, highlighted as a fenced code block through `MessageText`; Expand shows up to 200 lines, and shows whenever the lines are taller than the body (long wrapped log lines), with a fade at the bottom. No Open: the route sends text as a download. CSS in `styles/chat.css` (`.file-text-body`).                                                                        |
| `file-card.tsx`, `file-icons.ts`                           | Cards for every other file (SVG and HTML always download; a PDF opens), with the kind icon, the name cut in the middle (the copied `middleTruncateAttachmentName`) and "ZIP · 4.1 MB". `file-icons.ts` names kinds, types, sizes, lengths and highlighter languages.                                                                                                                                                                                                                                      |
| `hover-actions.tsx`                                        | Download, Open (only for the types the route sends inline: images, video, audio, PDF) and Copy link on hover and keyboard focus, leaving out what a card itself already does; Download only on tiles narrower than 88 px; hidden on touch screens.                                                                                                                                                                                                                                                        |
| `topic-thumbnail.tsx`                                      | Up to 3 image thumbnails on a topic card, beside its badge ("3 images", "report.pdf", "2 images, 1 file"; `topicFiles` in `chat/timeline/topic-card-model.ts`).                                                                                                                                                                                                                                                                                                                                           |
| `file-urls.ts`, `local-previews.ts`, `use-in-view.ts`      | The session file route's addresses; the tab's own copies of the files it uploaded (filled by the upload queue), so a sent message never flashes; and "has it come near the visible part of the list it scrolls in" (the nearest scrolling ancestor is the observer's root).                                                                                                                                                                                                                               |
| `upload-store.ts`, `upload.ts`                             | The tab's upload queue (zustand): a tray of chips per message box, 3 uploads at a time, each started at its turn through `callNow`, outside the line of writes. The file goes to the signed form by `XMLHttpRequest`, with "45% · about 2 min left". A lost connection backs off 2 s to 120 s and fails after 10 minutes; a 429 for uploads in progress waits; a form near its end is asked for again. It announces "3 of 10 files uploaded" at most every 2 s.                                           |
| `intake.ts`, `edit-files.ts`                               | Before an upload: the limits (100 MB, empty files, 10 per message, no folders), which paste carries files (no text, only their names, or HTML of only images), screenshot names ("Screenshot 2026-12-20 at 14.32.05.png"), HEIC to JPEG when the browser can. `edit-files.ts`: what an edit's Save changes, and its question before it removes files.                                                                                                                                                     |
| `attachment-tray.tsx`, `attach-button.tsx`                 | The tray above the text (the `attachments` slot of `ComposerCard`): image and video tiles, and file chips with progress, Retry and X. The paperclip button (Mod+U) and its hidden file input.                                                                                                                                                                                                                                                                                                             |
| `composer-files.tsx`, `files-settings.ts`                  | `useComposerFiles` gives a message box its tray, picker and refusal banner. `files-settings.ts` reads `files.settings`; with uploads off, the button, Mod+U and drop targets are hidden.                                                                                                                                                                                                                                                                                                                  |
| `drop-target.tsx`, `drop-overlay.tsx`                      | Drop targets on the copied `makeWorkspaceFileDropHandlers`: the thread and task panels, the message editor, both dialogs, and the channel timeline (it opens New thread with the files). The innermost target shows its overlay; dragging text shows none. A window guard in the board shell cancels drops elsewhere.                                                                                                                                                                                     |

A task's brief shows its files under the brief in `TaskDetails`, also when the brief has no
text. The delete confirmation names the files that go with a message
(`chat/message/delete-title.ts`). "Open" goes to the file at full size in a new tab until the
file page exists, and shows only for the types the browser shows rather than downloads. A
thread whose opening post has only files is titled after its first file, on the server and on
its topic card.

Unverified: `react-zoom-pan-pinch` 4.4.0 with React 19.3 and the React Compiler was checked by the
build and tests only; the dev check covers zoom and swipe in a browser.

## Proposed session screens

1. Render the session's timeline items with the T3 Code helpers. See [screens.md](./screens.md).
2. The board's channel timelines, thread chats and task chats, and the chat at `/chat`, use
   Message Scroller.
   For session timelines, Legend List is the default pending a comparison with Message Scroller.
   One library owns scrolling. See [libraries.md](./libraries.md#legend-list-or-message-scroller).
3. Build the diff panel with a Pierre worker provider and theme hook, a patched
   `@pierre/diffs`, and a thin wrapper for `@pierre/trees`. Copy the T3 Code diff files with the
   sync script (Proposed, P31).
4. The session sidebar, composer, new-session form and settings screens.
