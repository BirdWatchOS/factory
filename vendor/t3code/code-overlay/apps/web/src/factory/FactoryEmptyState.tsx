// What a person sees when this browser has no server saved.
//
// Upstream explains here how to start T3 Code on a computer and pair it. In Factory, servers are
// made on Factory's Servers page, so this block sends the person there instead.

import { Button } from "../components/ui/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "../components/ui/empty";
import { FACTORY_SERVERS_URL } from "./openNote";

export function FactoryEmptyState() {
  return (
    <Empty className="flex-1">
      <EmptyHeader>
        <EmptyTitle>No server connected in this browser</EmptyTitle>
        <EmptyDescription>
          Your coding agents run on a server that Factory makes for you. On Factory's Servers page,
          press Open Code or New session on your server. That connects this browser to it. No server
          yet? Press Add server there first. It is ready in about 4 minutes.
        </EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        {/* A plain link, not the router's: Factory is outside this app. */}
        <Button render={<a href={FACTORY_SERVERS_URL} />} size="sm">
          Open Servers in Factory
        </Button>
      </EmptyContent>
    </Empty>
  );
}
