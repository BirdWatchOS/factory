// A small dialog that asks for one or two fields, such as a reason, a result or needs.
import { Button } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/dialog";
import { Input } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/input";
import { Label } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/label";
import { Textarea } from "@birdwatch/factory-ui/src/vendor/t3code/components/ui/textarea";
import { type FormEvent, useState } from "react";

import { errorText } from "~/lib/board";

export interface PromptField {
  name: string;
  label: string;
  placeholder?: string;
  defaultValue?: string;
  multiline?: boolean;
  required?: boolean;
  hint?: string;
}

export interface PromptRequest {
  title: string;
  description?: string;
  submit: string;
  destructive?: boolean;
  fields: PromptField[];
  run: (values: Record<string, string>) => Promise<unknown>;
}

export function PromptDialog({
  request,
  onClose,
}: {
  request: PromptRequest | null;
  onClose: () => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!request) return;
    const form = new FormData(event.currentTarget);
    const values = Object.fromEntries(
      request.fields.map((f) => [f.name, String(form.get(f.name) ?? "")]),
    );
    setPending(true);
    setError(null);
    try {
      await request.run(values);
      onClose();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog
      open={request !== null}
      onOpenChange={(open) => {
        if (!open) {
          setError(null);
          onClose();
        }
      }}
    >
      {request ? (
        <DialogPopup>
          <form onSubmit={submit} className="contents">
            <DialogHeader>
              <DialogTitle>{request.title}</DialogTitle>
              {request.description ? (
                <DialogDescription>{request.description}</DialogDescription>
              ) : null}
            </DialogHeader>
            <DialogPanel>
              {request.fields.map((f) => (
                <div key={f.name} className="space-y-1.5">
                  <Label htmlFor={`prompt-${f.name}`}>{f.label}</Label>
                  {f.multiline ? (
                    <Textarea
                      id={`prompt-${f.name}`}
                      name={f.name}
                      placeholder={f.placeholder}
                      defaultValue={f.defaultValue}
                      required={f.required}
                      rows={3}
                    />
                  ) : (
                    <Input
                      id={`prompt-${f.name}`}
                      name={f.name}
                      placeholder={f.placeholder}
                      defaultValue={f.defaultValue}
                      required={f.required}
                    />
                  )}
                  {f.hint ? <p className="text-muted-foreground text-xs">{f.hint}</p> : null}
                </div>
              ))}
              {error ? <p className="text-destructive-foreground text-sm">{error}</p> : null}
            </DialogPanel>
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={onClose}>
                Cancel
              </Button>
              <Button
                type="submit"
                variant={request.destructive ? "destructive" : "default"}
                disabled={pending}
              >
                {pending ? "Working…" : request.submit}
              </Button>
            </DialogFooter>
          </form>
        </DialogPopup>
      ) : null}
    </Dialog>
  );
}
