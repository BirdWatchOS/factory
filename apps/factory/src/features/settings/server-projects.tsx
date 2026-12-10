// The Projects part of a server's card. A project is one GitHub repo on the server: T3 Code's
// own projects, and repos that are being cloned or failed to clone. A ready project starts a
// session in T3 Code; a failed clone says why, and can be tried again or dismissed. Factory does
// not remove projects: that is done in T3 Code.
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import { Spinner } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/spinner";
import { PlusIcon, SquareArrowOutUpRightIcon } from "lucide-react";
import { useId } from "react";

import { projectActions, projectErrorText, projectLabel, projectsErrorText } from "./code-servers";
import { useAddProject, useDismissProject } from "./mutations";
import type { CodeServerRow, ServerAccount, ServerProject, ServerState } from "./queries";

type Server = Pick<CodeServerRow, "id" | "name">;

function ProjectRow({
  server,
  project,
  github,
  pairing,
  opening,
  onNewSession,
}: {
  server: Server;
  project: ServerProject;
  /** The server's GitHub sign-in: what to do about a repo GitHub refused depends on it. */
  github: ServerAccount;
  /** A pairing is under way on this card, so no other can start. */
  pairing: boolean;
  /** That pairing is for this project. */
  opening: boolean;
  onNewSession: (project: ServerProject) => void;
}) {
  const add = useAddProject();
  const dismiss = useDismissProject();
  const label = projectLabel(project);
  const can = projectActions(project);
  const error = projectErrorText(project, github);
  const { repo } = project;
  const busy = add.isPending || dismiss.isPending;
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-1.5">
      {/* The base width makes the buttons fold under the text in a narrow window. */}
      <div className="min-w-0 flex-1 basis-40">
        <p className="truncate font-medium text-foreground text-sm" title={label}>
          {label}
        </p>
        {project.status === "cloning" ? (
          <p className="flex items-center gap-1.5 text-muted-foreground text-xs">
            <Spinner aria-hidden="true" size="xs" tone="muted" />
            Cloning…
          </p>
        ) : null}
        {error ? <p className="break-words text-destructive-foreground text-xs">{error}</p> : null}
      </div>
      <div className="flex shrink-0 items-center gap-1">
        {can.retry && repo ? (
          <Button
            aria-label={`Try again: clone ${repo}`}
            disabled={busy}
            onClick={() => add.mutate({ id: server.id, repo })}
            size="compact"
            variant="outline"
          >
            {add.isPending ? <Spinner /> : null}
            Try again
          </Button>
        ) : null}
        {can.dismiss && repo ? (
          <Button
            aria-label={`Dismiss ${repo}`}
            disabled={busy}
            onClick={() => dismiss.mutate({ id: server.id, repo })}
            size="compact"
            variant="ghost"
          >
            {dismiss.isPending ? <Spinner /> : null}
            Dismiss
          </Button>
        ) : null}
        {can.newSession ? (
          <Button
            aria-label={`New session in ${label}`}
            disabled={pairing}
            onClick={() => onNewSession(project)}
            size="compact"
            variant="outline"
          >
            {opening ? <Spinner /> : <SquareArrowOutUpRightIcon aria-hidden="true" />}
            New session
          </Button>
        ) : null}
      </div>
    </li>
  );
}

export function ServerProjects({
  server,
  state,
  pairing,
  openingPath,
  onAdd,
  onNewSession,
}: {
  server: Server;
  state: ServerState;
  /** A pairing is under way on this card: Open Code, or New session for openingPath. */
  pairing: boolean;
  /** The folder of the project that pairing is for. Null when there is none. */
  openingPath: string | null;
  /** Opens the Add project dialog. */
  onAdd: () => void;
  onNewSession: (project: ServerProject) => void;
}) {
  const titleId = useId();
  const { projects } = state;
  const listProblem = projectsErrorText(state.projectsError);
  return (
    <section aria-labelledby={titleId} className="px-3 py-3 sm:px-4">
      <div className="flex min-h-7 items-center justify-between gap-3">
        <h4 className="font-medium text-muted-foreground text-xs" id={titleId}>
          Projects
        </h4>
        <Button
          aria-label={`Add project to ${server.name}`}
          onClick={onAdd}
          size="compact"
          variant="outline"
        >
          <PlusIcon aria-hidden="true" />
          Add project
        </Button>
      </div>
      {listProblem ? <p className="mt-1 text-muted-foreground text-xs">{listProblem}</p> : null}
      {projects.length > 0 ? (
        <>
          <ul className="mt-1 flex flex-col">
            {projects.map((project) => (
              <ProjectRow
                github={state.accounts.github}
                key={project.path}
                onNewSession={onNewSession}
                opening={pairing && openingPath === project.path}
                pairing={pairing}
                project={project}
                server={server}
              />
            ))}
          </ul>
          <p className="text-muted-foreground text-xs">
            New session opens T3 Code in that repo. T3 Code calls a session a thread. To remove a
            project once it is cloned, use its project settings in T3 Code.
          </p>
        </>
      ) : listProblem ? null : (
        // With no list from T3 Code, "No projects yet" could be wrong.
        <p className="mt-1 text-muted-foreground text-xs">
          No projects yet. A project is one GitHub repo on this server.
        </p>
      )}
    </section>
  );
}
