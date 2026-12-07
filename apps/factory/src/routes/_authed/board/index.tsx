import { createFileRoute, redirect } from "@tanstack/react-router";

export const Route = createFileRoute("/_authed/board/")({
  beforeLoad: () => {
    throw redirect({ to: "/board/$board", params: { board: "main" } });
  },
});
