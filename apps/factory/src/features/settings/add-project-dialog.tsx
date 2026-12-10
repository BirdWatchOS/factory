// Adds a GitHub repo to a server as a project: the server clones it in the background, and its
// row on the card shows "Cloning…". With the server signed in to GitHub, the person picks from
// their repos (the 300 most recently pushed), or pastes owner/name or a github.com address for
// any other repo. Without it, a public repo can still be added by name. Arrow keys move between
// the repos; Enter in the box adds the repo the text names, or goes to the first match.
import {
  Alert,
  AlertDescription,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/alert";
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/dialog";
import { Input } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/input";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/input-group";
import { ScrollArea } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/scroll-area";
import { Spinner } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/spinner";
import { CircleAlertIcon, SearchIcon } from "lucide-react";
import { type FormEvent, type KeyboardEvent, useId, useRef, useState } from "react";

import { Chip } from "~/components/chip";
import { RowSkeleton } from "~/components/row-skeleton";
import { errorText } from "~/lib/board";

import { filterRepos, isAdded, parseRepo, REPO_PROBLEM, repoToAdd } from "./code-servers";
import { useAddProject } from "./mutations";
import {
  type CodeServerRow,
  type ServerProject,
  type ServerRepo,
  type ServerState,
  useServerRepos,
} from "./queries";

type Server = Pick<CodeServerRow, "id" | "name">;

function AddError({ error }: { error: string | null }) {
  if (!error) return null;
  return (
    <Alert role="alert" variant="error">
      <CircleAlertIcon />
      <AlertDescription>{error}</AlertDescription>
    </Alert>
  );
}

function RepoRow({
  repo,
  label,
  description,
  isPrivate,
  added,
  adding,
  disabled,
  onPick,
}: {
  repo: string;
  /** What the row says: the repo, or 'Add "owner/name"' for one that is not in the list. */
  label: string;
  description?: string | null;
  isPrivate?: boolean;
  /** The repo is a project on the server already. */
  added: boolean;
  /** This repo is being added. */
  adding: boolean;
  /** Another repo is being added. */
  disabled: boolean;
  onPick: (repo: string) => void;
}) {
  return (
    <li className="relative flex min-h-10 items-center gap-3 rounded-lg px-3 py-2 has-[[data-repo-row]:focus-visible]:bg-accent/60 has-[[data-repo-row]:enabled]:hover:bg-accent/40">
      {added ? null : (
        <button
          aria-label={`Add ${repo}`}
          className="absolute inset-0 rounded-lg outline-none"
          data-repo-row=""
          disabled={disabled}
          onClick={() => onPick(repo)}
          type="button"
        />
      )}
      <div className="pointer-events-none flex min-w-0 flex-1 flex-col">
        <span className="flex min-w-0 items-center gap-2">
          <span className="truncate font-medium text-sm">{label}</span>
          {isPrivate ? <Chip size="sm">Private</Chip> : null}
        </span>
        {description ? (
          <span className="truncate text-muted-foreground text-xs">{description}</span>
        ) : null}
      </div>
      {added ? <span className="shrink-0 text-muted-foreground text-xs">Added</span> : null}
      {adding ? <Spinner className="shrink-0" size="sm" tone="muted" /> : null}
    </li>
  );
}

/** The server is signed in to GitHub: search the person's repos, or paste any repo. */
function PickRepo({
  server,
  projects,
  addingRepo,
  error,
  text,
  onTextChange,
  onPick,
}: {
  server: Server;
  projects: readonly ServerProject[];
  /** The repo being added. Null when none is. */
  addingRepo: string | null;
  error: string | null;
  /** What is in the search box. */
  text: string;
  onTextChange: (text: string) => void;
  onPick: (repo: string) => void;
}) {
  const listRef = useRef<HTMLUListElement>(null);
  const searchId = useId();
  const repos = useServerRepos(server.id, true);
  const listed: readonly ServerRepo[] = repos.data?.repos ?? [];
  const shown = filterRepos(listed, text);
  // What the text names when it is a repo the list does not have: it can be added all the same.
  const extra = repoToAdd(listed, text);
  const adding = addingRepo !== null;

  const rows = () =>
    Array.from(listRef.current?.querySelectorAll<HTMLElement>("[data-repo-row]") ?? []);
  const focusRow = (index: number) => {
    const all = rows();
    all[Math.max(0, Math.min(index, all.length - 1))]?.focus();
  };
  const onSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      focusRow(0);
    } else if (event.key === "Enter") {
      event.preventDefault();
      // Enter starts a clone, so it takes only a whole owner/name. Part of a name goes to the
      // first match instead: another Enter there adds it.
      const repo = parseRepo(text);
      if (repo) {
        if (!adding && !isAdded(projects, repo)) onPick(repo);
      } else if (text.trim()) {
        focusRow(0);
      }
    }
  };
  const onListKeyDown = (event: KeyboardEvent<HTMLUListElement>) => {
    // A held Enter repeats on the row it moved to: only a new press adds a repo.
    if (event.key === "Enter" && event.repeat) {
      event.preventDefault();
      return;
    }
    const all = rows();
    const at = all.findIndex((row) => row === document.activeElement);
    if (at === -1) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      focusRow(at + 1);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      if (at === 0) document.getElementById(searchId)?.focus();
      else focusRow(at - 1);
    } else if (event.key === "Home") {
      event.preventDefault();
      focusRow(0);
    } else if (event.key === "End") {
      event.preventDefault();
      focusRow(all.length - 1);
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-col gap-3 px-6 pb-3">
        <InputGroup>
          <InputGroupAddon>
            <SearchIcon aria-hidden />
          </InputGroupAddon>
          <InputGroupInput
            aria-label="Search your repos, or paste owner/name"
            autoCapitalize="none"
            autoComplete="off"
            autoFocus
            id={searchId}
            onChange={(event) => onTextChange(event.target.value)}
            onKeyDown={onSearchKeyDown}
            placeholder="Search your repos, or paste owner/name"
            spellCheck={false}
            type="search"
            value={text}
          />
        </InputGroup>
        <AddError error={error} />
      </div>
      <ScrollArea className="min-h-0 flex-1" scrollFade>
        {extra || shown.length > 0 ? (
          <ul
            aria-label="Repos"
            className="flex flex-col p-2"
            onKeyDown={onListKeyDown}
            ref={listRef}
          >
            {extra ? (
              <RepoRow
                added={isAdded(projects, extra)}
                adding={addingRepo === extra}
                disabled={adding}
                key={`add:${extra}`}
                label={`Add "${extra}"`}
                onPick={onPick}
                repo={extra}
              />
            ) : null}
            {shown.map((each) => (
              <RepoRow
                added={isAdded(projects, each.repo)}
                adding={addingRepo === each.repo}
                description={each.description}
                disabled={adding}
                isPrivate={each.private}
                key={each.repo}
                label={each.repo}
                onPick={onPick}
                repo={each.repo}
              />
            ))}
          </ul>
        ) : null}
        {repos.isPending ? (
          <RowSkeleton className="p-4" count={5} label="Loading your repos" />
        ) : repos.isError && !repos.data ? (
          <div className="flex flex-col items-start gap-2 p-6">
            <p className="text-muted-foreground text-sm" role="alert">
              {errorText(repos.error)}
            </p>
            <Button
              disabled={repos.isFetching}
              onClick={() => void repos.refetch()}
              size="compact"
              variant="outline"
            >
              {repos.isFetching ? <Spinner /> : null}
              Try again
            </Button>
          </div>
        ) : shown.length === 0 && !extra ? (
          <p className="p-6 text-muted-foreground text-sm">
            {text.trim()
              ? "No repo matches. Paste owner/name to add another repo."
              : "GitHub shows no repos for your account. Paste owner/name to add one."}
          </p>
        ) : null}
        {repos.data?.more ? (
          <p className="px-6 pb-4 text-muted-foreground text-xs">
            Showing your 300 most recently pushed repos.
          </p>
        ) : null}
      </ScrollArea>
    </div>
  );
}

/** The server is not signed in to GitHub: a public repo can be added by name. */
function NameRepo({
  adding,
  error,
  text,
  onTextChange,
  onPick,
  onSignIn,
}: {
  adding: boolean;
  error: string | null;
  /** What is in the box for the repo's name. */
  text: string;
  onTextChange: (text: string) => void;
  onPick: (repo: string) => void;
  onSignIn: () => void;
}) {
  const inputId = useId();
  const [problem, setProblem] = useState<string | null>(null);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (adding) return;
    const repo = parseRepo(text);
    setProblem(repo ? null : REPO_PROBLEM);
    if (repo) onPick(repo);
  };

  return (
    <form className="contents" noValidate onSubmit={submit}>
      <DialogPanel>
        <div className="flex flex-col items-start gap-2">
          <p className="text-muted-foreground text-sm">
            Sign in to GitHub to pick from your repos. A public repo can be added by name.
          </p>
          <Button disabled={adding} onClick={onSignIn} size="default" variant="outline">
            Sign in to GitHub
          </Button>
        </div>
        <div className="flex flex-col gap-2">
          <Input
            aria-describedby={problem ? `${inputId}-error` : undefined}
            aria-invalid={problem ? true : undefined}
            aria-label="Repo, as owner/name"
            autoCapitalize="none"
            autoComplete="off"
            id={inputId}
            onChange={(event) => onTextChange(event.currentTarget.value)}
            placeholder="owner/name"
            readOnly={adding}
            size="default"
            spellCheck={false}
            value={text}
          />
          {problem ? (
            <p
              className="text-destructive-foreground text-xs leading-4"
              id={`${inputId}-error`}
              role="alert"
            >
              {problem}
            </p>
          ) : null}
        </div>
        <AddError error={error} />
      </DialogPanel>
      <DialogFooter>
        <DialogClose disabled={adding} render={<Button size="default" variant="outline" />}>
          Cancel
        </DialogClose>
        <Button disabled={adding} size="default" type="submit">
          {adding ? <Spinner /> : null}
          Add project
        </Button>
      </DialogFooter>
    </form>
  );
}

export function AddProjectDialog({
  server,
  state,
  open,
  onOpenChange,
  onSignIn,
}: {
  server: Server;
  state: ServerState;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Closes this dialog and opens the GitHub sign-in. */
  onSignIn: () => void;
}) {
  const add = useAddProject({ errorToast: false });
  const [error, setError] = useState<string | null>(null);
  // Here, not in the boxes: a repo typed before the GitHub sign-in is still there after it.
  const [text, setText] = useState("");
  const addingRepo = add.isPending ? (add.variables?.repo ?? null) : null;

  const changeOpen = (next: boolean) => {
    // The answer says whether the clone started, so the dialog waits for it.
    if (add.isPending) return;
    if (!next) {
      setError(null);
      setText("");
    }
    onOpenChange(next);
  };

  async function pick(repo: string) {
    if (add.isPending) return;
    setError(null);
    try {
      // The new project goes into the server's state: its row on the card shows "Cloning…".
      await add.mutateAsync({ id: server.id, repo });
      setText("");
      onOpenChange(false);
    } catch (cause) {
      setError(errorText(cause));
    }
  }

  return (
    <Dialog onOpenChange={changeOpen} open={open}>
      <DialogPopup
        className="flex max-h-[min(40rem,calc(100dvh-3rem))] max-w-xl flex-col"
        closeButtonSize="icon-sm"
      >
        <DialogHeader>
          <DialogTitle>Add project</DialogTitle>
          <DialogDescription>A project is one GitHub repo on this server.</DialogDescription>
        </DialogHeader>
        {state.accounts.github.status === "signed_in" ? (
          <PickRepo
            addingRepo={addingRepo}
            error={error}
            onPick={(repo) => void pick(repo)}
            onTextChange={setText}
            projects={state.projects}
            server={server}
            text={text}
          />
        ) : (
          <NameRepo
            adding={add.isPending}
            error={error}
            onPick={(repo) => void pick(repo)}
            onSignIn={() => {
              setError(null);
              onSignIn();
            }}
            onTextChange={setText}
            text={text}
          />
        )}
      </DialogPopup>
    </Dialog>
  );
}
