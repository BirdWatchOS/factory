import { handleChatApi } from "~/server/chat-api";

// The chat API behind /chat (src/server/chat-api.ts).
export function GET(request: Request): Promise<Response> {
  return handleChatApi(request);
}

export function POST(request: Request): Promise<Response> {
  return handleChatApi(request);
}
