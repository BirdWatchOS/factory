// Your profile photo on the Account page: your avatar at 64 px with Upload photo (or Replace
// photo) and Remove photo. A photo the server would refuse (not a PNG, JPEG, WebP or GIF, or over
// 10 MB) is refused before the upload. After the crop step (features/files/photo-crop-dialog.tsx),
// the original uploads with a progress ring around the avatar, then people.setPhoto makes the
// photo; every open tab shows it within a second (the people channel).
import { toastManager } from "@birdwatch/factory-ui/src/components/toast";
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import { normalizeType } from "@birdwatch/factory-backend/lib/fileRules";
import { ImageUpIcon, Trash2Icon } from "lucide-react";
import { type ChangeEvent, use, useRef, useState } from "react";

import { Avatar, photoOf, PhotosContext } from "~/components/avatar";
import { useBoardAction } from "~/data/mutations";
import type { Crop } from "~/features/files/photo-crop";
import { PHOTO_ACCEPT, photoProblem } from "~/features/files/photo-crop";
import { type PickedPhoto, PhotoCropDialog } from "~/features/files/photo-crop-dialog";
import { isUploadError, PHOTO_UPLOAD_FAILED, uploadPhotoFile } from "~/features/files/photo-upload";
import { useFilesEnabled } from "~/features/files/files-settings";
import { api } from "~/lib/api";
import { errorText } from "~/lib/board";

/** The ring's radius in its 72 × 72 box: 4 px outside a 64 px avatar. */
const RING_RADIUS = 34;
const RING_LENGTH = 2 * Math.PI * RING_RADIUS;

/** The upload's progress around the avatar. */
function ProgressRing({ sent }: { sent: number }) {
  const percent = Math.round(sent * 100);
  return (
    <svg
      aria-label="Uploading your photo"
      aria-valuemax={100}
      aria-valuemin={0}
      aria-valuenow={percent}
      className="pointer-events-none absolute -inset-1 size-18 -rotate-90"
      role="progressbar"
      viewBox="0 0 72 72"
    >
      <circle
        className="stroke-border"
        cx="36"
        cy="36"
        fill="none"
        r={RING_RADIUS}
        strokeWidth="3"
      />
      <circle
        className="stroke-primary transition-[stroke-dashoffset] duration-200"
        cx="36"
        cy="36"
        fill="none"
        r={RING_RADIUS}
        strokeDasharray={RING_LENGTH}
        strokeDashoffset={RING_LENGTH * (1 - sent)}
        strokeLinecap="round"
        strokeWidth="3"
      />
    </svg>
  );
}

export function PhotoEditor({ actor, name }: { actor: string; name: string }) {
  const enabled = useFilesEnabled();
  const hasPhoto = photoOf(use(PhotosContext), actor, "person") !== null;
  const setPhoto = useBoardAction(api.people.setPhoto, { errorToast: false });
  const input = useRef<HTMLInputElement>(null);
  const [picked, setPicked] = useState<(PickedPhoto & { file: File }) | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  // The part of the upload sent, from 0 to 1, while a photo is being saved; null otherwise.
  const [sent, setSent] = useState<number | null>(null);
  const busy = sent !== null || setPhoto.isPending;

  const pick = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0];
    // The same file can be picked again after Cancel.
    event.currentTarget.value = "";
    if (!file) return;
    const refused = photoProblem(file);
    setProblem(refused);
    if (refused) return;
    setPicked({ file, type: normalizeType(file.type), url: URL.createObjectURL(file) });
  };

  const close = () => {
    if (picked) URL.revokeObjectURL(picked.url);
    setPicked(null);
  };

  const save = async (crop: Crop | null) => {
    if (!picked) return;
    const { file, type } = picked;
    close();
    setSent(0);
    try {
      const id = await uploadPhotoFile(file, type, setSent);
      await setPhoto.mutateAsync({ file: id, ...(crop ? { crop } : {}) });
    } catch (error) {
      toastManager.add({
        type: "error",
        title: isUploadError(error) ? PHOTO_UPLOAD_FAILED : errorText(error),
      });
    } finally {
      setSent(null);
    }
  };

  const remove = () => {
    setPhoto.mutate(
      { file: null },
      {
        onError: (error) => toastManager.add({ type: "error", title: errorText(error) }),
      },
    );
  };

  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div className="flex min-w-0 flex-wrap items-center gap-3">
        <span className="relative inline-grid shrink-0">
          <Avatar actor={actor} displayName={name} kind="person" size="xl" />
          {sent !== null ? <ProgressRing sent={sent} /> : null}
        </span>
        {enabled ? (
          <div className="flex flex-wrap items-center gap-2">
            <input
              accept={PHOTO_ACCEPT}
              aria-hidden="true"
              className="hidden"
              onChange={pick}
              ref={input}
              tabIndex={-1}
              type="file"
            />
            <Button
              disabled={busy}
              onClick={() => input.current?.click()}
              size="xs"
              variant="outline"
            >
              <ImageUpIcon aria-hidden="true" />
              {hasPhoto ? "Replace photo" : "Upload photo"}
            </Button>
            {hasPhoto ? (
              <Button disabled={busy} onClick={remove} size="xs" variant="outline">
                <Trash2Icon aria-hidden="true" />
                Remove photo
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>
      {problem ? (
        <p className="text-destructive-foreground text-xs" role="alert">
          {problem}
        </p>
      ) : null}
      <PhotoCropDialog onCancel={close} onSave={(crop) => void save(crop)} photo={picked} />
    </div>
  );
}
