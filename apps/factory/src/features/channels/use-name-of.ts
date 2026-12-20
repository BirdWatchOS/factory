// Names for actor IDs and principals, from the mentionables list: "Toan Nguyen" for user:toan.
// Falls back to the handle while the list loads or for someone it does not hold.
import { useQuery } from "@tanstack/react-query";

import { q } from "~/data/queries";
import { useParams } from "~/lib/router";

import { handleOf, principalOf } from "./channel-model";

export function useNameOf(): (id: string) => string {
  const { data } = useQuery(q.mentionables(useParams().board));
  const names = new Map<string, string>();
  for (const m of data ?? []) {
    names.set(m.actor, m.name);
    if (m.kind !== "agent") names.set(m.principal, m.name);
  }
  return (id) => names.get(id) ?? names.get(principalOf(id)) ?? handleOf(id);
}
