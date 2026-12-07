// The not-found screen: unknown addresses, missing boards and missing messages.
// After t3code@cba2f06 apps/web/src/routes/__root.tsx (RootRouteNotFoundView).
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/empty";
import { Link, type NotFoundRouteProps } from "@tanstack/react-router";
import { CompassIcon } from "lucide-react";

/** The router's default not-found component. */
export function RouteNotFound(_props: NotFoundRouteProps) {
  return <NotFound />;
}

export function NotFound({
  title = "Page not found",
  description = "This link doesn't point to a board, channel or page in Factory. It may have been mistyped, or the board was renamed.",
}: {
  title?: string;
  description?: string;
}) {
  return (
    <div className="flex h-full min-h-80 w-full flex-1 items-center justify-center">
      <Empty>
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <CompassIcon />
          </EmptyMedia>
          <EmptyTitle>{title}</EmptyTitle>
          <EmptyDescription>{description}</EmptyDescription>
        </EmptyHeader>
        <EmptyContent>
          <Button render={<Link to="/board" replace />}>Go to the main board</Button>
        </EmptyContent>
      </Empty>
    </div>
  );
}
