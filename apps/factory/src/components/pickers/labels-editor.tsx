// Edit a message's labels: chips you can remove, and a field that adds key=value pairs (Enter or
// a comma adds; Backspace in the empty field removes the last). Keys under board.* belong to the
// board: they stay hidden and are kept as they are.
import { cn } from "@birdwatch/factory-ui/src/lib/utils";
import {
  Autocomplete,
  AutocompleteEmpty,
  AutocompleteInput,
  AutocompleteItem,
  AutocompleteList,
  AutocompletePopup,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/autocomplete";
import { Badge } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/badge";
import { XIcon } from "lucide-react";
import { matchSorter } from "match-sorter";
import { useId, useState } from "react";

import { labelText, visibleLabels } from "~/components/label-chips";
import { parseLabels } from "~/lib/board";

const MAX_SUGGESTIONS = 20;

export function LabelsEditor({
  value,
  onChange,
  suggestions = [],
  label = "Labels",
  placeholder = "Add a label: key=value",
  disabled = false,
  className,
}: {
  value: Record<string, string>;
  onChange: (labels: Record<string, string>) => void;
  /** Pairs used elsewhere on the board, offered as you type: ["kind=bug", "area=db"]. */
  suggestions?: readonly string[];
  label?: string;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
}) {
  const errorId = useId();
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const shown = visibleLabels(value);
  const offered = suggestions.filter((pair) => {
    const at = pair.indexOf("=");
    const key = at < 0 ? pair : pair.slice(0, at);
    return !key.startsWith("board.") && value[key] !== (at < 0 ? "" : pair.slice(at + 1));
  });
  const filtered = draft.trim()
    ? matchSorter([...offered], draft.trim()).slice(0, MAX_SUGGESTIONS)
    : offered.slice(0, MAX_SUGGESTIONS);

  const add = (text: string): boolean => {
    if (!text.trim()) return false;
    let parsed: Record<string, string>;
    try {
      parsed = parseLabels(text);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Write labels as key=value.");
      return false;
    }
    if (Object.keys(parsed).some((key) => key.startsWith("board."))) {
      setError("Labels that start with board. belong to the board.");
      return false;
    }
    setError(null);
    setDraft("");
    onChange({ ...value, ...parsed });
    return true;
  };

  const remove = (key: string) => {
    const next = { ...value };
    delete next[key];
    onChange(next);
  };

  return (
    <div className={cn("flex min-w-0 flex-col gap-2", className)}>
      {shown.length > 0 ? (
        <ul aria-label={label} className="flex flex-wrap gap-1">
          {shown.map(([key, text]) => (
            <li key={key}>
              <Badge
                className="max-w-60 gap-0.5 pe-0.5 font-normal"
                size="default"
                variant="outline"
              >
                <span className="truncate">
                  <span className="text-muted-foreground">{text ? `${key}:` : key}</span>
                  {text ? ` ${text}` : null}
                </span>
                <button
                  aria-label={`Remove label ${labelText(key, text)}`}
                  className="inline-flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-sm text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none"
                  disabled={disabled}
                  onClick={() => remove(key)}
                  type="button"
                >
                  <XIcon className="size-3" />
                </button>
              </Badge>
            </li>
          ))}
        </ul>
      ) : null}
      <Autocomplete
        filteredItems={filtered}
        items={offered}
        onValueChange={(next, details) => {
          if (details.reason === "item-press") {
            add(next);
            return;
          }
          setError(null);
          if (next.endsWith(",")) {
            add(next.slice(0, -1));
            return;
          }
          setDraft(next);
        }}
        value={draft}
      >
        <AutocompleteInput
          aria-describedby={error ? errorId : undefined}
          aria-invalid={error ? true : undefined}
          aria-label={`Add to ${label.toLowerCase()}`}
          disabled={disabled}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.nativeEvent.isComposing && draft.trim()) {
              event.preventDefault();
              add(draft);
            } else if (event.key === "Backspace" && draft === "" && shown.length > 0) {
              remove(shown[shown.length - 1]![0]);
            }
          }}
          placeholder={placeholder}
          size="sm"
        />
        {offered.length > 0 ? (
          <AutocompletePopup>
            <AutocompleteEmpty>No matching labels.</AutocompleteEmpty>
            <AutocompleteList>
              {(pair: string) => (
                <AutocompleteItem key={pair} value={pair}>
                  {pair}
                </AutocompleteItem>
              )}
            </AutocompleteList>
          </AutocompletePopup>
        ) : null}
      </Autocomplete>
      {error ? (
        <p className="text-destructive-foreground text-xs" id={errorId} role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
