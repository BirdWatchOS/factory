// "Leave channel", with a confirm. Leaving a private channel takes away your access, so the
// popup closes and, if you are in that channel, you go to the board's home page.
import {
  Button,
  type ButtonSize,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import { useLocation, useNavigate } from "@tanstack/react-router";
import { useState } from "react";

import { ConfirmDialog } from "~/components/confirm-dialog";
import { errorCode, errorText } from "~/lib/board";

import { closeChannelSettings } from "./channel-dialogs-store";
import type { Info } from "./channel-optimistic";
import { useLeaveChannel } from "./mutations";

/** The server's last_member refusal, in our words. */
export const LAST_MEMBER_TEXT =
  "You're the last member of this private channel. Add someone before you leave.";

export function LeaveChannelButton({
  board,
  info,
  size = "sm",
  variant = "outline",
}: {
  board: string;
  info: Info;
  size?: ButtonSize;
  variant?: "outline" | "ghost";
}) {
  const [confirming, setConfirming] = useState(false);
  const navigate = useNavigate();
  const pathname = useLocation({ select: (location) => location.pathname });
  // A toast reports a refusal: the optimistic leave can unmount this button (and its confirm)
  // before the server answers.
  const leave = useLeaveChannel({
    errorToast: (error) =>
      errorCode(error) === "last_member" ? LAST_MEMBER_TEXT : errorText(error),
  });
  const path = info.path;
  const isPrivate = info.membership.visibility === "private";
  const viewing = (() => {
    try {
      const here = decodeURIComponent(pathname);
      const base = `/board/${board}/c/${path}`;
      return here === base || here.startsWith(`${base}/`);
    } catch {
      return false;
    }
  })();

  const confirm = async () => {
    try {
      await leave.mutateAsync({ board, path });
    } catch {
      return;
    }
    if (isPrivate) {
      closeChannelSettings();
      if (viewing) void navigate({ to: "/board/$board", params: { board } });
    }
  };

  return (
    <>
      <Button onClick={() => setConfirming(true)} size={size} variant={variant}>
        Leave channel
      </Button>
      <ConfirmDialog
        confirmLabel="Leave channel"
        description={
          isPrivate
            ? `#${path} is private: you lose access to it and every channel under it until a member adds you back.`
            : `#${path} leaves your sidebar. You can join it again from Browse channels.`
        }
        onConfirm={confirm}
        onOpenChange={setConfirming}
        open={confirming}
        title={`Leave #${path}?`}
      />
    </>
  );
}
