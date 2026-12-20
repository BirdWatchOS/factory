import { handleFileGet } from "~/server/files-api";

// One file for the signed-in person: the session file route (src/server/files-api.ts). Next.js
// answers HEAD with this GET, without the body.
export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await context.params;
  return await handleFileGet(request, id);
}
