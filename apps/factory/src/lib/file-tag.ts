// The session's file tag (GET /api/session, lib/session.ts): a value of this session alone that
// every file address carries (features/files/file-urls.ts). A browser can keep a file in the
// tab's memory past a sign-out, where Clear-Site-Data may not reach; an address of the new
// session never matches one of the old, so the browser asks the server, which checks who may
// read it. "" before the session is known and when signed out: the addresses carry no tag then.
let tag = "";

export function fileTag(): string {
  return tag;
}

export function setFileTag(value: string | undefined): void {
  tag = value ?? "";
}
