// Profile photos for every avatar (components/avatar.tsx PhotosContext): the signed-in shell reads
// people.photos once and keeps it live through the people channel (a photo change reaches every
// open tab within a second). Until it loads, or if it fails, avatars show initials.
import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";

import { PhotosContext } from "~/components/avatar";
import { boardQuery } from "~/data/board-query";
import { api } from "~/lib/api";

const NONE: Readonly<Record<string, string>> = {};

/** Who has a profile photo: the file ID by principal (user:<handle>). */
export const photosQuery = () => boardQuery(api.people.photos, {});

export function PhotosProvider({ children }: { children: ReactNode }) {
  const { data } = useQuery(photosQuery());
  return <PhotosContext value={data?.photos ?? NONE}>{children}</PhotosContext>;
}
