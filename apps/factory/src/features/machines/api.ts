// The browser's side of the machines API (src/routes/api/machines/$.ts), behind Settings →
// Machines. The JSON shapes are shared with the server in ~/harness/machine-api-types.
// After features/harness-chat/api.ts (the chat API's fetch wrapper).
import type {
  CreateMachineBody,
  MachineApiErrorBody,
  MachineApiErrorCode,
  MachinesResponse,
  MachineView,
  OkResponse,
  SignInStartResponse,
  SignInStateResponse,
  StartMachineResponse,
} from "~/harness/machine-api-types";

/** A failed call: the server's error code and message, or "network" when it was not reached. */
export class MachineApiError extends Error {
  readonly status: number;
  readonly code: MachineApiErrorCode | "network";
  constructor(status: number, code: MachineApiErrorCode | "network", message: string) {
    super(message);
    this.name = "MachineApiError";
    this.status = status;
    this.code = code;
  }
}

function isErrorBody(body: unknown): body is MachineApiErrorBody {
  if (body === null || typeof body !== "object" || !("error" in body)) return false;
  const error = (body as { error: unknown }).error;
  return (
    error !== null &&
    typeof error === "object" &&
    typeof (error as { code?: unknown }).code === "string" &&
    typeof (error as { message?: unknown }).message === "string"
  );
}

function codeForStatus(status: number): MachineApiErrorCode {
  if (status === 401) return "unauthorized";
  if (status === 403) return "forbidden";
  if (status === 404) return "not_found";
  if (status === 409) return "busy";
  if (status === 400) return "invalid";
  return "internal";
}

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api/machines${path}`, {
      ...init,
      credentials: "same-origin",
      headers: {
        accept: "application/json",
        ...(init.body === undefined ? {} : { "content-type": "application/json" }),
      },
    });
  } catch (error) {
    if (init.signal?.aborted) throw error;
    throw new MachineApiError(0, "network", "Can't reach the server. Check your connection.");
  }
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const code = isErrorBody(body) ? body.error.code : codeForStatus(response.status);
    const message = isErrorBody(body)
      ? body.error.message
      : `The server answered ${response.status}.`;
    throw new MachineApiError(response.status, code, message);
  }
  return body as T;
}

const machinePath = (machineId: string) => `/${encodeURIComponent(machineId)}`;
const signInPath = (machineId: string, loginId: string) =>
  `${machinePath(machineId)}/sign-in/${encodeURIComponent(loginId)}`;

function post<T>(path: string, body?: unknown): Promise<T> {
  return call<T>(path, {
    method: "POST",
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

export const machinesApi = {
  /** The machines the caller may see, and what the server allows. */
  list: (signal?: AbortSignal) => call<MachinesResponse>("", signal ? { signal } : {}),
  /** Adds a machine (role owners only) and asks the machine provider to create it. */
  create: (body: CreateMachineBody) => post<MachineView>("", body),
  /** Starts a stopped machine. It keeps starting on its own; the list shows its state. */
  start: (machineId: string) => post<StartMachineResponse>(`${machinePath(machineId)}/start`),
  /** Stops the machine. Refused while chat turns run on it. */
  stop: (machineId: string) => post<OkResponse>(`${machinePath(machineId)}/stop`),
  /** Deletes the machine and its disk. `name` is the machine's name, typed to confirm. */
  deleteMachine: (machineId: string, name: string) =>
    post<OkResponse>(`${machinePath(machineId)}/delete`, { name }),
  rename: (machineId: string, name: string) =>
    post<OkResponse>(`${machinePath(machineId)}/rename`, { name }),
  /** Starts Claude Code's own sign-in on the machine (its owner only), for a subscription login. */
  signInStart: (machineId: string) =>
    post<SignInStartResponse>(`${machinePath(machineId)}/sign-in`),
  /** How the sign-in is going. Each read also keeps the machine starting. */
  signInState: (machineId: string, loginId: string, signal?: AbortSignal) =>
    call<SignInStateResponse>(signInPath(machineId, loginId), signal ? { signal } : {}),
  /** Hands the code Anthropic shows to the sign-in. The code is a credential: never log it. */
  signInCode: (machineId: string, loginId: string, code: string) =>
    post<OkResponse>(`${signInPath(machineId, loginId)}/code`, { code }),
  signInCancel: (machineId: string, loginId: string) =>
    post<OkResponse>(`${signInPath(machineId, loginId)}/cancel`),
};

/** What to show for a failed call: the server's message, which is safe to show, or `fallback`. */
export function machineErrorText(
  error: unknown,
  fallback = "Something went wrong. Try again.",
): string {
  return error instanceof MachineApiError ? error.message : fallback;
}
