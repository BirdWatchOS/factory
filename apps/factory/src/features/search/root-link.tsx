import { Link, useNavigate } from "@tanstack/react-router";
import type { ComponentProps } from "react";

import { rootTarget, type RootPlace } from "./root-target";

export { rootTitle, rootOpenLabel } from "./root-target";

export function RootLink({
  board,
  root,
  message,
  ...props
}: Omit<ComponentProps<"a">, "href"> & {
  board: string;
  root: RootPlace;
  message?: string | number;
}) {
  return <Link {...props} {...rootTarget(board, root, message)} />;
}

export function useOpenRoot() {
  const navigate = useNavigate();
  return (board: string, root: RootPlace, message?: string | number) =>
    void navigate(rootTarget(board, root, message));
}
