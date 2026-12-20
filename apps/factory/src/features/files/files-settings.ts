// Whether uploads are set up on this server (files.settings). On a local run without the AWS
// settings the server answers files_not_set_up, so the attach button, Mod+U, paste and every drop
// target stay hidden. Asked once and kept for the session: it changes only with a deploy.
import { useQuery } from "@tanstack/react-query";

import { call } from "~/data/call";
import { api } from "~/lib/api";

export const filesSettingsQuery = {
  queryKey: ["files-settings"] as const,
  queryFn: () => call("query", api.files.settings, {}),
  staleTime: Number.POSITIVE_INFINITY,
  gcTime: Number.POSITIVE_INFINITY,
  retry: 2,
};

/** True once the server says uploads work here; false while asking and when they don't. */
export function useFilesEnabled(): boolean {
  return useQuery(filesSettingsQuery).data?.enabled === true;
}
