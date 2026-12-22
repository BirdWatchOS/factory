// The task menus, as in Linear: Status (number keys 1 to 6), Priority (0 to 4) and Assignee
// (Assign to me, No assignee, then people ranked by match-sorter), each a combobox with a
// filter box where Enter picks, and Labels (the board's labels with a filter box, and Create
// label for new "key: value" or key=value text; a label that would replace the task's other value
// of its key says so). The task panel's header, the Tasks page rows and the Inbox
// show them; S, P, A and L open them (task-keys.ts). Each popup is named for screen readers.
// Inside a menu only the number keys pick; every letter goes to the filter box, so typing "Ian"
// finds Ian (the I beside Assign to me is a hint for the key outside the menu). On a closed
// menu button a letter or digit never picks an item: it goes on to the task keys. Each change
// shows at once and offers Undo (mutations.ts useUpdateTask). After a pick on a row, focus
// follows the task to its new place (task-keys.ts keepRowFocus). On a touch screen a menu opens
// without the cursor in its filter box, so the on-screen keyboard stays down until you tap it.
// After t3code@cba2f06 apps/web/src/components/chat/ComposerCodeBlockLanguagePicker.tsx (a
// combobox with a search box over a short list).
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import {
  Combobox,
  ComboboxEmpty,
  ComboboxItem,
  ComboboxList,
  ComboboxPopup,
  ComboboxSearchInput,
  ComboboxTrigger,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/combobox";
import { Kbd } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/kbd";
import { SharedTooltipTrigger } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/shared-tooltip";
import { useQuery } from "@tanstack/react-query";
import { CheckIcon, PlusIcon, TagIcon, UserRoundIcon, UserRoundXIcon } from "lucide-react";
import { matchSorter } from "match-sorter";
import { type ReactElement, type ReactNode, type RefObject, useState } from "react";

import { ActorName, authorDisplay } from "~/components/actor-name";
import { Avatar } from "~/components/avatar";
import { LabelChips, labelText, visibleLabels } from "~/components/label-chips";
import { TASK_PRIORITIES, TaskPriorityIcon, taskPriorityLabel } from "~/components/task-priority";
import { TASK_STATUSES, TaskStatusGlyph, taskStatusLabel } from "~/components/task-status";
import { q, useMe } from "~/data/queries";
import { useActorNames } from "~/features/chat/queries";
import {
  actorName,
  type MessageView,
  parseLabels,
  type TaskPriority,
  type TaskStatus,
} from "~/lib/board";

import { useMenuFocus } from "./menu-focus";
import { type TaskFields, useSetLabels, useUpdateTask } from "./mutations";
import { taskQueries } from "./queries";
import { keepRowFocus, rowLink, type TaskMenu, taskTargetKey, useTaskKeyTarget } from "./task-keys";

/** Where the menus sit: the panel header (named buttons), a list row or an Inbox row (icons). */
export type TaskMenuPlace = "header" | "row";

export interface MenuOption {
  value: string;
  label: string;
  icon: ReactNode;
  /** The number key that picks it while the filter box is empty ("1"), shown at the row's end. */
  shortcut?: string;
  /** A key shown at the row's end that works outside the menu only ("I" for Assign to me). */
  hint?: string;
  /** More words the filter box matches. */
  keywords?: string;
}

// At phone width the menus open almost full width under their button.
const POPUP_CLASS = "w-64 max-sm:w-[calc(100vw-1rem)]";

/** The option a shortcut key picks ("3" is In Progress in the status menu), or null. */
export function optionForKey(options: readonly MenuOption[], key: string): MenuOption | null {
  return options.find((option) => option.shortcut === key) ?? null;
}

/**
 * The option a key pressed in the filter box picks at once: a number key while the box is
 * empty and no modifier is held. Anything else types into the box.
 */
export function optionForFilterKey(
  options: readonly MenuOption[],
  query: string,
  event: Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "altKey">,
): MenuOption | null {
  if (query || event.metaKey || event.ctrlKey || event.altKey) return null;
  return optionForKey(options, event.key);
}

/**
 * Whether a key pressed on a closed menu button is a letter or digit that a task key or the
 * page may want (S, P, L, I, 3). Base UI's closed combobox button picks the first item whose
 * name starts with a typed letter (its typeahead), so L on the Priority button set Low and I on
 * the Status button set In Progress. These keys skip that typeahead and reach the task keys.
 */
export function skipsTriggerTypeahead(
  event: Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "altKey">,
): boolean {
  if (event.metaKey || event.ctrlKey || event.altKey) return false;
  return event.key.length === 1 && event.key !== " ";
}

/** A closed menu button's key handler: a letter or digit never picks an item (see above). */
export function stopTriggerTypeahead(
  event: Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "altKey"> & {
    preventBaseUIHandler?: () => void;
  },
) {
  if (skipsTriggerTypeahead(event)) event.preventBaseUIHandler?.();
}

/** Where a menu wants focus when it closes: an element, true for its trigger, or false for none. */
export type MenuFinalFocus = () => HTMLElement | boolean;

/**
 * Whether Enter in a menu's filter box should do nothing: text is typed and no row matches it.
 * Base UI closes the menu on such an Enter, which dropped the text without a word; the menu stays
 * open instead, saying why nothing matches (a label that is written wrong says how to write it).
 */
export function keepsTypedText(
  event: { key: string; nativeEvent: Pick<KeyboardEvent, "isComposing"> },
  query: string,
  matches: number,
): boolean {
  if (event.key !== "Enter" || event.nativeEvent.isComposing) return false;
  return query.trim() !== "" && matches === 0;
}

/** A touch opens the menu without the cursor in its filter box, so the keyboard stays down. */
function menuInitialFocus(openType: string): boolean {
  return openType !== "touch";
}

/**
 * A short list to pick one value from, with a filter box. While the box is empty, a shortcut key
 * picks its option at once (Linear's number keys).
 */
export function OptionMenu({
  label,
  options,
  value,
  onPick,
  open,
  onOpenChange,
  trigger,
  children,
  placeholder,
  align = "start",
  empty = "Nothing matches.",
  finalFocus,
  create,
  side,
  anchor,
}: {
  /** What is picked, for screen readers: "Status". */
  label: string;
  options: readonly MenuOption[];
  value: string | null;
  onPick: (value: string) => void;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** The trigger button (its look); `children` is its content. */
  trigger: ReactElement;
  children: ReactNode;
  placeholder: string;
  align?: "start" | "center" | "end";
  empty?: string;
  /** Where focus goes when it closes; its trigger by default (see menu-focus.ts). */
  finalFocus?: MenuFinalFocus | undefined;
  /**
   * An option made from what is typed, listed last when no option has that value; or why the
   * text makes none, shown in place of the list. `entered` is true once Enter was pressed on
   * text that nothing matches, until the text changes.
   */
  create?: ((query: string, entered: boolean) => MenuOption | { error: string } | null) | undefined;
  /**
   * Where the menu opens, and what it lines up with: the bar for changing many tasks opens its
   * menus above itself at phone width, as wide as the screen, like a bottom sheet.
   */
  side?: "top" | "bottom" | undefined;
  anchor?: RefObject<HTMLElement | null> | undefined;
}) {
  const [query, setQuery] = useState("");
  const [entered, setEntered] = useState(false);
  const [innerOpen, setInnerOpen] = useState(false);
  const shown = open ?? innerOpen;
  const {
    triggerRef,
    popupRef,
    pressed,
    finalFocus: returnFocus,
  } = useMenuFocus(shown, { fallback: true, target: finalFocus });
  const changeQuery = (next: string) => {
    setQuery(next);
    setEntered(false);
  };
  const setOpen = (next: boolean) => {
    if (!next) changeQuery("");
    setInnerOpen(next);
    onOpenChange?.(next);
  };
  const selected = options.find((option) => option.value === value) ?? null;
  const matched = query.trim()
    ? matchSorter([...options], query.trim(), { keys: ["label", "keywords"] })
    : [...options];
  const made = create && query.trim() ? create(query.trim(), entered) : null;
  const refused = made && "error" in made ? made.error : null;
  const extra =
    made && !("error" in made) && !options.some((option) => option.value === made.value)
      ? made
      : null;
  const items = extra ? [...options, extra] : options;
  const filtered = extra ? [...matched, extra] : matched;
  const pick = (option: MenuOption | null) => {
    if (option && option.value !== value) onPick(option.value);
  };
  return (
    <Combobox
      autoHighlight
      filteredItems={filtered}
      isItemEqualToValue={(a, b) => a.value === b.value}
      itemToStringLabel={(option) => option.label}
      items={items}
      onOpenChange={(next) => {
        if (next) pressed();
        setOpen(next);
      }}
      onValueChange={pick}
      open={shown}
      value={selected}
    >
      <ComboboxTrigger onKeyDown={stopTriggerTypeahead} ref={triggerRef} render={trigger}>
        {children}
      </ComboboxTrigger>
      <ComboboxPopup
        align={align}
        aria-label={label}
        className={POPUP_CLASS}
        finalFocus={returnFocus}
        initialFocus={menuInitialFocus}
        ref={popupRef}
        {...(side ? { side } : {})}
        {...(anchor ? { anchor } : {})}
      >
        <ComboboxSearchInput
          aria-label={`Filter ${label.toLowerCase()}`}
          onChange={(event) => changeQuery(event.target.value)}
          onKeyDown={(event) => {
            if (keepsTypedText(event, query, filtered.length)) {
              event.preventDefault();
              event.preventBaseUIHandler();
              setEntered(true);
              return;
            }
            const hit = optionForFilterKey(options, query, event);
            if (!hit) return;
            event.preventDefault();
            pick(hit);
            setOpen(false);
          }}
          placeholder={placeholder}
          value={query}
        />
        <ComboboxEmpty>{refused ?? empty}</ComboboxEmpty>
        <ComboboxList scrollAreaClassName="max-h-72">
          {(option: MenuOption) => (
            <ComboboxItem key={option.value || "none"} selectedFill={false} value={option}>
              <span className="flex size-4 shrink-0 items-center justify-center">
                {option.icon}
              </span>
              <span className="min-w-0 flex-1 truncate">{option.label}</span>
              {option.value === value ? (
                <CheckIcon aria-hidden="true" className="size-3.5" />
              ) : null}
              {(option.shortcut ?? option.hint) ? (
                <Kbd className="ms-1">{option.shortcut ?? option.hint}</Kbd>
              ) : null}
            </ComboboxItem>
          )}
        </ComboboxList>
      </ComboboxPopup>
    </Combobox>
  );
}

export const STATUS_OPTIONS: MenuOption[] = TASK_STATUSES.map((status) => ({
  value: status.id,
  label: status.label,
  icon: <TaskStatusGlyph decorative status={status.id} />,
  shortcut: status.key,
}));

export const PRIORITY_OPTIONS: MenuOption[] = TASK_PRIORITIES.map((priority) => ({
  value: priority.id,
  label: priority.label,
  icon: <TaskPriorityIcon decorative priority={priority.id} />,
  shortcut: priority.key,
}));

const ME = "__me__";
const NONE = "__none__";

/**
 * A small menu button on a touch phone: a 44 px touch target (an invisible box centred on the
 * button), as T3 Code's combobox buttons have. Only the places that space these buttons far
 * enough apart use it, so targets never overlap: the Tasks page rows (44 px apart, task-row.tsx)
 * and the task panel's Priority and Assignee (task-header-controls.tsx). Other rows (the Inbox)
 * leave it off.
 */
const TOUCH_TARGET =
  "max-sm:pointer-coarse:after:absolute max-sm:pointer-coarse:after:top-1/2 max-sm:pointer-coarse:after:left-1/2 max-sm:pointer-coarse:after:size-11 max-sm:pointer-coarse:after:-translate-1/2";

/** A trigger button: named in the header, an icon in a row (above the row's link). */
function triggerButton(
  place: TaskMenuPlace,
  label: string,
  disabled: boolean,
  className?: string,
  touchTarget = false,
) {
  return place === "header" ? (
    <Button
      aria-label={label}
      className={cn("min-w-0 max-w-full", touchTarget && TOUCH_TARGET, className)}
      disabled={disabled}
      size="xs"
      type="button"
      variant="outline"
    />
  ) : (
    <Button
      aria-label={label}
      className={cn("relative z-10", touchTarget && TOUCH_TARGET, className)}
      disabled={disabled}
      size="icon-xs"
      type="button"
      variant="ghost"
    />
  );
}

/** What every task menu takes besides its value. */
interface TaskMenuProps {
  place: TaskMenuPlace;
  disabled?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Where focus goes when the menu closes (a row's link); its trigger by default. */
  finalFocus?: MenuFinalFocus | undefined;
  /**
   * Names the task key in the trigger's label ("Change status (S)"). Off where the keys do not
   * work, such as the New task dialog.
   */
  keyHint?: boolean;
  /**
   * The button gets a 44 px touch target on touch phones: the Tasks page rows, and the task
   * panel's Priority and Assignee, which show only an icon there.
   */
  touchTarget?: boolean;
}

/** The trigger's name for screen readers, with its task key when the key works there. */
function withKey(label: string, key: string, keyHint: boolean): string {
  return keyHint ? `${label} (${key})` : label;
}

/** Open state and focus props passed on to OptionMenu, without undefined values. */
function menuState({ open, onOpenChange, finalFocus }: TaskMenuProps) {
  return {
    ...(open !== undefined ? { open } : {}),
    ...(onOpenChange ? { onOpenChange } : {}),
    ...(finalFocus ? { finalFocus } : {}),
  };
}

/** The status menu. In a row the trigger is the glyph alone. */
export function StatusMenu({
  status,
  onPick,
  ...props
}: TaskMenuProps & {
  status: TaskStatus;
  onPick: (status: TaskStatus) => void;
}) {
  const { place, disabled = false, keyHint = true, touchTarget = false } = props;
  const label = taskStatusLabel(status);
  return (
    <OptionMenu
      label="Status"
      onPick={(value) => onPick(value as TaskStatus)}
      options={STATUS_OPTIONS}
      placeholder="Change status…"
      trigger={triggerButton(
        place,
        withKey(`Status: ${label}. Change status`, "S", keyHint),
        disabled,
        undefined,
        touchTarget,
      )}
      value={status}
      {...menuState(props)}
    >
      <TaskStatusGlyph decorative status={status} />
      {place === "header" ? <span className="truncate">{label}</span> : null}
    </OptionMenu>
  );
}

/** The priority menu. In the header, No priority shows its icon alone. */
export function PriorityMenu({
  priority,
  onPick,
  ...props
}: TaskMenuProps & {
  priority: TaskPriority;
  onPick: (priority: TaskPriority) => void;
}) {
  const { place, disabled = false, keyHint = true, touchTarget = false } = props;
  const label = taskPriorityLabel(priority);
  return (
    <OptionMenu
      label="Priority"
      onPick={(value) => onPick(value as TaskPriority)}
      options={PRIORITY_OPTIONS}
      placeholder="Set priority…"
      trigger={triggerButton(
        place,
        withKey(`Priority: ${label}. Set priority`, "P", keyHint),
        disabled,
        place === "header" ? (priority === "none" ? "px-1.5" : "max-sm:px-1.5") : undefined,
        touchTarget,
      )}
      value={priority}
      {...menuState(props)}
    >
      <TaskPriorityIcon decorative priority={priority} />
      {place === "header" && priority !== "none" ? (
        // At phone width the header shows the icon alone, so Status, Priority and Assignee fit
        // on one line (task-header-controls.tsx).
        <span className="truncate max-sm:hidden">{label}</span>
      ) : null}
    </OptionMenu>
  );
}

/** An empty dashed avatar: nobody is assigned. */
function NoAssignee({ className }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "grid size-4 shrink-0 place-items-center rounded-full border border-dashed border-muted-foreground/60 text-muted-foreground",
        className,
      )}
    >
      <UserRoundIcon className="size-2.5" />
    </span>
  );
}

/** The people an assignee menu lists after Assign to me and No assignee. */
export interface AssigneePerson {
  actor: string;
  name: string;
  handle: string;
}

/**
 * The assignee menu's options: Assign to me (its I key works outside the menu only, so typing
 * "i" filters), No assignee, the people, and the current assignee when nobody else lists them.
 */
export function assigneeMenuOptions({
  me,
  people,
  assignee,
  nameOf,
}: {
  me: { principal: string; name: string; handle: string };
  people: readonly AssigneePerson[];
  assignee: string | null;
  nameOf: (actor: string) => string;
}): MenuOption[] {
  const options: MenuOption[] = [
    {
      value: ME,
      label: "Assign to me",
      icon: <Avatar actor={me.principal} size="2xs" />,
      hint: "I",
      keywords: `${me.name} ${me.handle} me`,
    },
    { value: NONE, label: "No assignee", icon: <UserRoundXIcon className="size-4" /> },
    ...people.map((person) => ({
      value: person.actor,
      label: person.name,
      icon: <Avatar actor={person.actor} size="2xs" />,
      keywords: `${person.handle} ${person.actor}`,
    })),
  ];
  if (assignee && assignee !== me.principal && !people.some((p) => p.actor === assignee)) {
    options.push({
      value: assignee,
      label: nameOf(assignee),
      icon: <Avatar actor={assignee} size="2xs" />,
    });
  }
  return options;
}

/**
 * The assignee menu: Assign to me, No assignee, then the board's people (never agents or
 * services), ranked by match-sorter as you type.
 */
export function AssigneeMenu({
  board,
  assignee,
  onPick,
  ...props
}: TaskMenuProps & {
  board: string;
  assignee: string | null;
  onPick: (assignee: string | null) => void;
}) {
  const { place, disabled = false, keyHint = true, touchTarget = false } = props;
  const me = useMe();
  const names = useActorNames();
  const people = (useQuery(q.mentionables(board)).data ?? [])
    .filter((option) => option.kind === "person" && !option.actor.includes("+"))
    .filter((option) => option.actor !== me.principal);
  const options = assigneeMenuOptions({
    me,
    people,
    assignee,
    nameOf: (actor) => names.get(actor) ?? actorName(actor),
  });
  const author = assignee ? authorDisplay(assignee, names) : null;
  const label = withKey(
    author ? `Assignee: ${author.name}. Change assignee` : "Assign",
    "A",
    keyHint,
  );
  return (
    <OptionMenu
      empty="No one matches."
      label="Assignee"
      onPick={(value) => onPick(value === NONE ? null : value === ME ? me.principal : value)}
      options={options}
      placeholder="Assign to…"
      trigger={triggerButton(
        place,
        label,
        disabled,
        place === "header" ? "max-sm:px-1.5" : undefined,
        touchTarget,
      )}
      value={assignee === null ? NONE : assignee === me.principal ? ME : assignee}
      {...menuState(props)}
    >
      {assignee ? (
        <Avatar actor={assignee} size={place === "header" ? "2xs" : "xs"} />
      ) : (
        <NoAssignee className={place === "row" ? "size-5" : undefined} />
      )}
      {place === "header" ? (
        // The avatar alone at phone width, as Priority's icon.
        <span
          className={cn("min-w-0 truncate max-sm:hidden", !assignee && "text-muted-foreground")}
        >
          {assignee ? (
            <ActorName actor={assignee} compact name={names.get(assignee)} weight="medium" />
          ) : (
            "Assign"
          )}
        </span>
      ) : null}
    </OptionMenu>
  );
}

/** One label the labels menu lists ("area=db", or a bare key), or the row that creates one. */
export interface LabelOption {
  /** "area=db", or "area" for a label without a value; "__create__" for the Create row. */
  value: string;
  key: string;
  text: string;
  /** What the row says: "area: db", or "Create label “area: db”". */
  label: string;
  /** The labels the Create row adds. */
  create?: Record<string, string>;
}

/**
 * What picking `option` would replace on a task with `labels`, as the row's second line:
 * "Replaces area: db" when the task has another value of the key. Null when it replaces nothing
 * (a new key, or the label the task has, which a pick removes).
 */
export function labelReplaces(option: LabelOption, labels: Record<string, string>): string | null {
  const adds = option.create ? Object.entries(option.create) : [[option.key, option.text] as const];
  const replaced = adds.flatMap(([key, text]) => {
    const current = labels[key];
    return current === undefined || current === text ? [] : [labelText(key, current)];
  });
  return replaced.length > 0 ? `Replaces ${replaced.join(", ")}` : null;
}

const CREATE = "__create__";

function labelValue(key: string, text: string): string {
  return text ? `${key}=${text}` : key;
}

/**
 * The labels the labels menu lists: the task's own first (as they were when the menu opened),
 * then the board's (the labels on its recent tasks) by name, then any the task gained since that
 * neither list has yet; each key=value pair once. Labels under board.* belong to the board and
 * are left out.
 */
export function labelMenuOptions(
  own: Record<string, string>,
  board: readonly (readonly [string, string])[],
  current: Record<string, string> = {},
): LabelOption[] {
  const seen = new Set<string>();
  const options: LabelOption[] = [];
  const add = ([key, text]: readonly [string, string]) => {
    const value = labelValue(key, text);
    if (key.startsWith("board.") || seen.has(value)) return;
    seen.add(value);
    options.push({ value, key, text, label: labelText(key, text) });
  };
  visibleLabels(own).forEach(add);
  [...board].sort(([a, x], [b, y]) => a.localeCompare(b) || x.localeCompare(y)).forEach(add);
  visibleLabels(current).forEach(add);
  return options;
}

/**
 * What the filter box would create: a Create row for "key: value" (as labels show) or key=value
 * text that no listed label is, or the reason it cannot ("Write labels as key: value"). Null
 * while the box is empty or the text names listed labels.
 */
export function labelToCreate(
  query: string,
  options: readonly LabelOption[],
): { option: LabelOption } | { error: string } | null {
  const text = query.trim();
  if (!text) return null;
  const known = (value: string) =>
    options.some((option) => option.value === value || option.label === value);
  if (known(text)) return null;
  let labels: Record<string, string>;
  try {
    labels = parseLabels(text);
  } catch (cause) {
    return { error: cause instanceof Error ? cause.message : "Write labels as key: value." };
  }
  if (Object.entries(labels).every(([key, value]) => known(labelValue(key, value)))) return null;
  const shown = Object.entries(labels)
    .map(([key, value]) => labelText(key, value))
    .join(", ");
  return {
    option: { value: CREATE, key: "", text: "", label: `Create label “${shown}”`, create: labels },
  };
}

/** The task's labels after picking (or unpicking) one option of the labels menu. */
export function labelsAfterPick(
  labels: Record<string, string>,
  option: LabelOption,
): Record<string, string> {
  if (option.create) return { ...labels, ...option.create };
  if (labels[option.key] === option.text) {
    const next = { ...labels };
    delete next[option.key];
    return next;
  }
  // One value per key: picking area=ui replaces area=db.
  return { ...labels, [option.key]: option.text };
}

/**
 * The labels menu: the task's label chips, or "Label", opening a list of the board's labels
 * with a filter box, as in Linear. Picking a label adds it (or removes it when the task has it)
 * and the menu stays open; typing "key: value" that no label is offers "Create label". A row
 * whose pick would replace the task's other value of that key says so ("Replaces area: db").
 * L opens it.
 */
export function LabelsMenu({
  root,
  disabled = false,
  open,
  onOpenChange,
}: {
  root: MessageView;
  disabled?: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const setLabels = useSetLabels();
  const [query, setQuery] = useState("");
  const {
    triggerRef,
    popupRef,
    pressed,
    finalFocus: returnFocus,
  } = useMenuFocus(open, { fallback: true });
  const shown = visibleLabels(root.labels);
  // The labels on the board's 200 most recently changed tasks; loaded once the menu opens. A
  // label only older tasks carry is not listed: typing it offers Create label.
  const recent = useQuery({ ...taskQueries.labels(root.board), enabled: open }).data;
  // The task's labels when the menu opened stay first while it is open, so a row never moves
  // under the keyboard when it is picked, and a label removed by mistake stays in the list.
  const [openedWith, setOpenedWith] = useState<Record<string, string> | null>(null);
  if (open && openedWith === null) setOpenedWith(root.labels);
  else if (!open && openedWith !== null) setOpenedWith(null);
  const options = labelMenuOptions(
    openedWith ?? root.labels,
    (recent?.tasks ?? []).flatMap((summary) => visibleLabels(summary.root.labels)),
    root.labels,
  );
  const selected = options.filter((option) => root.labels[option.key] === option.text);
  const creating = labelToCreate(query, options);
  const createRow = creating && "option" in creating ? [creating.option] : [];
  const filtered = [
    ...(query.trim() ? matchSorter(options, query.trim(), { keys: ["value", "label"] }) : options),
    ...createRow,
  ];
  const change = (next: Record<string, string>) => {
    const set: Record<string, string> = {};
    const unset: string[] = [];
    for (const [key, value] of Object.entries(next)) {
      if (key.startsWith("board.")) continue;
      if (root.labels[key] !== value) set[key] = value;
    }
    for (const [key] of shown) {
      if (!(key in next)) unset.push(key);
    }
    if (Object.keys(set).length === 0 && unset.length === 0) return;
    setLabels.mutate({
      board: root.board,
      id: root.id,
      ...(Object.keys(set).length > 0 ? { set } : {}),
      ...(unset.length > 0 ? { unset } : {}),
    });
  };
  const pick = (next: LabelOption[]) => {
    // Each press toggles one row: the one that joined, or the one that left.
    const toggled =
      next.find((option) => !selected.some((s) => s.value === option.value)) ??
      selected.find((option) => !next.some((n) => n.value === option.value));
    setQuery("");
    if (toggled) change(labelsAfterPick(root.labels, toggled));
  };
  return (
    <Combobox<LabelOption, true>
      autoHighlight
      disabled={disabled}
      filteredItems={filtered}
      isItemEqualToValue={(a, b) => a.value === b.value}
      itemToStringLabel={(option) => option.label}
      items={[...options, ...createRow]}
      multiple
      onOpenChange={(next) => {
        if (next) pressed();
        else setQuery("");
        onOpenChange(next);
      }}
      onValueChange={pick}
      open={open}
      value={selected}
    >
      <SharedTooltipTrigger
        label="Labels (L)"
        render={
          <ComboboxTrigger
            onKeyDown={stopTriggerTypeahead}
            ref={triggerRef}
            render={
              <Button
                aria-label={shown.length > 0 ? "Edit labels (L)" : "Add label (L)"}
                className="min-w-0 max-w-full"
                disabled={disabled}
                size="xs"
                type="button"
                variant="outline"
              />
            }
          />
        }
      >
        {shown.length > 0 ? (
          <LabelChips className="flex-nowrap overflow-hidden" labels={root.labels} />
        ) : (
          <>
            <TagIcon aria-hidden="true" />
            {/* The icon alone at phone width, so the second line has room (task-header-controls.tsx). */}
            <span className="text-muted-foreground max-sm:hidden">Label</span>
          </>
        )}
      </SharedTooltipTrigger>
      <ComboboxPopup
        align="start"
        aria-label="Labels"
        className={POPUP_CLASS}
        finalFocus={returnFocus}
        initialFocus={menuInitialFocus}
        ref={popupRef}
      >
        <ComboboxSearchInput
          aria-label="Filter labels"
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (!keepsTypedText(event, query, filtered.length)) return;
            event.preventDefault();
            event.preventBaseUIHandler();
          }}
          placeholder="Find or create a label…"
          value={query}
        />
        <ComboboxEmpty>
          {creating && "error" in creating
            ? creating.error
            : "No labels yet. Type key: value to create one."}
        </ComboboxEmpty>
        <ComboboxList scrollAreaClassName="max-h-72">
          {(option: LabelOption) => {
            const replaces = labelReplaces(option, root.labels);
            return (
              <ComboboxItem key={option.value} selectedFill={false} value={option}>
                <span className="flex size-4 shrink-0 items-center justify-center">
                  {option.create ? (
                    <PlusIcon aria-hidden="true" className="size-4" />
                  ) : (
                    <TagIcon aria-hidden="true" className="size-3.5" />
                  )}
                </span>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate">{option.label}</span>
                  {replaces ? (
                    <span className="truncate text-muted-foreground text-xs">{replaces}</span>
                  ) : null}
                </span>
                {selected.some((s) => s.value === option.value) ? (
                  <CheckIcon aria-hidden="true" className="size-3.5" />
                ) : null}
              </ComboboxItem>
            );
          }}
        </ComboboxList>
      </ComboboxPopup>
    </Combobox>
  );
}

/**
 * A task's menus with their open state and their keys: registers the task under `surface` so S,
 * P, A, L and I reach it (task-keys.ts), and returns what the menus need. On a row, a change
 * keeps focus on the row, or on the row that took its place when the change moved it away.
 */
export function useTaskMenus(root: MessageView, surface: "row" | "panel", enabled: boolean) {
  const me = useMe();
  const update = useUpdateTask();
  const [menu, setMenu] = useState<TaskMenu | null>(null);
  const task = root.task;
  const key = enabled && task ? taskTargetKey(surface, root.board, root.id) : null;
  const change = (fields: TaskFields) => {
    update(root, fields);
    if (surface === "row" && key) keepRowFocus(key);
  };
  useTaskKeyTarget(key, {
    // Rows have no labels menu: L on a row reaches the panel (task-keys.ts taskKeyTarget).
    openMenu: (which) => setMenu(surface === "row" && which === "labels" ? null : which),
    assignToMe: () => change({ assignee: task?.assignee === me.principal ? null : me.principal }),
  });
  // A row's menu gives focus back to the row's link, where j, k and the task keys go on.
  const finalFocus: MenuFinalFocus | undefined =
    surface === "row" && key ? () => rowLink(key) ?? true : undefined;
  const control = (which: TaskMenu) => ({
    open: menu === which,
    onOpenChange: (open: boolean) => setMenu(open ? which : null),
    finalFocus,
  });
  return { change, control, menu, setMenu };
}
