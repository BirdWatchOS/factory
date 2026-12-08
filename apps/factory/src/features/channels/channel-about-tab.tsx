// The About tab: the channel's name, topic and description (edited in place, saved when the
// field loses focus; an empty field clears it), who made it and when, and its sub-channels.
// After t3code@cba2f06 apps/web/src/components/settings/settingsLayout.tsx (rows) and
// apps/web/src/hooks/useCommitOnBlur.ts (save on blur or Enter).
import { Input } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/input";
import { Textarea } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/textarea";
import { useCommitOnBlur } from "@birdwatch/factory-ui/src/vendor/t3code/hooks/useCommitOnBlur";
import { useSuspenseQuery } from "@tanstack/react-query";
import { LinkIcon } from "lucide-react";
import { useId, useState } from "react";

import { ActorName } from "~/components/actor-name";
import { CopyButton } from "~/components/copy-button";
import { appOrigin } from "~/components/message-text";
import { q } from "~/data/queries";
import { SettingsRow } from "~/features/settings/settings-row";
import { SettingsSection } from "~/features/settings/settings-section";
import { useTimeZone } from "~/lib/time";

import { countText, formatDate, membersText, visibilityText } from "./channel-model";
import { useUpdateChannel } from "./mutations";
import { NoChannelAccess } from "./no-channel-access";
import { useNameOf } from "./use-name-of";

// The server's limits (packages/backend/convex/lib/validate.ts).
const TOPIC_MAX = 250;
const DESCRIPTION_MAX = 1000;

export function ChannelAboutTab({ board, path }: { board: string; path: string }) {
  const { data: info } = useSuspenseQuery(q.channelInfo(board, path));
  const zone = useTimeZone();
  const nameOf = useNameOf();
  const update = useUpdateChannel();
  if (!info) return <NoChannelAccess />;
  const editable = info.rights.edit;
  const link = `${appOrigin()}/board/${encodeURIComponent(board)}/c/${path}`;

  return (
    <>
      <SettingsSection title="About">
        <SettingsRow
          control={
            <CopyButton
              copiedLabel="Link copied"
              icon={LinkIcon}
              label="Copy link"
              size="xs"
              value={link}
              variant="outline"
            >
              Copy link
            </CopyButton>
          }
          description="Names can't be changed."
          title={<span className="font-mono">#{path}</span>}
        />
        <SettingsRow
          description="One line that says what the channel is for. It shows under the channel's name."
          title="Topic"
        >
          {editable ? (
            <TopicField
              onCommit={(topic) => update.mutate({ board, path, topic })}
              value={info.topic ?? ""}
            />
          ) : (
            <ReadOnlyText empty="No topic." text={info.topic} />
          )}
        </SettingsRow>
        <SettingsRow
          description="What happens here, and anything people should know."
          title="Description"
        >
          {editable ? (
            <DescriptionField
              onCommit={(description) => update.mutate({ board, path, description })}
              value={info.description ?? ""}
            />
          ) : (
            <ReadOnlyText empty="No description." text={info.description} />
          )}
        </SettingsRow>
      </SettingsSection>
      <SettingsSection title="Details">
        <SettingsRow
          description={
            <>
              by{" "}
              <ActorName
                actor={info.createdBy}
                className="font-normal text-muted-foreground"
                name={nameOf(info.createdBy)}
              />{" "}
              on {formatDate(info.createdAt, zone)}
            </>
          }
          title="Created"
        />
        <SettingsRow description={membersText(info.membership)} title="Who is in it" />
        <SettingsRow description={visibilityText(info.membership)} title="Who can see it" />
        <SettingsRow
          description={
            info.subChannels === 0
              ? `None. Make one with a name such as ${path}/notes.`
              : `${countText(info.subChannels, "sub-channel")} you can see.`
          }
          title="Sub-channels"
        />
      </SettingsSection>
    </>
  );
}

function ReadOnlyText({ text, empty }: { text: string | null; empty: string }) {
  return text ? (
    <p className="whitespace-pre-wrap text-pretty text-sm">{text}</p>
  ) : (
    <p className="text-muted-foreground text-sm">{empty}</p>
  );
}

function TopicField({ value, onCommit }: { value: string; onCommit: (next: string) => void }) {
  const id = useId();
  const field = useCommitOnBlur(
    value,
    (next) => onCommit(next.trim()),
    (_previous, next) =>
      // A topic is one line.
      next.replace(/[\r\n]+/g, " "),
  );
  return (
    <div className="flex flex-col gap-1">
      <Input
        aria-describedby={`${id}-count`}
        aria-label="Topic"
        maxLength={TOPIC_MAX}
        placeholder="Add a topic"
        size="sm"
        {...field}
      />
      <p className="text-muted-foreground text-xs tabular-nums" id={`${id}-count`}>
        {field.value.length} / {TOPIC_MAX} · Saved when you leave the field. Empty it to remove it.
      </p>
    </div>
  );
}

function DescriptionField({
  value,
  onCommit,
}: {
  value: string;
  onCommit: (next: string) => void;
}) {
  const id = useId();
  // Saved when the field loses focus, as the topic is (useCommitOnBlur is for one-line inputs).
  const [draft, setDraft] = useState<string | null>(null);
  const shown = draft ?? value;
  return (
    <div className="flex flex-col gap-1">
      <Textarea
        aria-describedby={`${id}-count`}
        aria-label="Description"
        maxLength={DESCRIPTION_MAX}
        onBlur={() => {
          const next = (draft ?? value).trim();
          setDraft(null);
          if (next !== value.trim()) onCommit(next);
        }}
        onChange={(event) => setDraft(event.target.value)}
        onFocus={() => setDraft(value)}
        onKeyDown={(event) => {
          if (event.key === "Escape" && draft !== null && draft !== value) {
            // Esc undoes the edit first; a second Esc closes the popup.
            event.stopPropagation();
            setDraft(value);
          }
        }}
        placeholder="Add a description"
        rows={4}
        value={shown}
      />
      <p className="text-muted-foreground text-xs tabular-nums" id={`${id}-count`}>
        {shown.length} / {DESCRIPTION_MAX}
      </p>
    </div>
  );
}
