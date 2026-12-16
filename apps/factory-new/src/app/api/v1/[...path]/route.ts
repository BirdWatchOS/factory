import { handleBoardApi } from "@birdwatch/factory-backend/http";

// The board's HTTP API (packages/backend/src/http.ts, docs/board/api.md), served by this app,
// so agents call https://factory.birdwatch.com/api/v1/... with Authorization: Bearer <token>.
export function GET(request: Request): Promise<Response> {
  return handleBoardApi(request);
}

export function POST(request: Request): Promise<Response> {
  return handleBoardApi(request);
}

export function DELETE(request: Request): Promise<Response> {
  return handleBoardApi(request);
}
