// Settings → Machines reads and writes: the machines list from GET /api/machines, polled (3 s while
// a machine changes state or signs in, else 30 s), and the mutations, which refresh it. An open
// sign-in reads its own state every 2 s.
import {
  queryOptions,
  skipToken,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";

import type {
  CreateMachineBody,
  MachinesResponse,
  SignInStateResponse,
} from "~/harness/machine-api-types";

import { MachineApiError, machinesApi } from "./api";
import { MACHINES_FAST_MS, machinesRefetchMs, SIGN_IN_POLL_MS, signInEnded } from "./machine-state";

/** The list's cache key. Every mutation invalidates it. */
export const machinesKey = ["machines", "list"] as const;

/** A refusal (4xx) is not tried again; a network or server error is. */
function isFinal(error: unknown): boolean {
  return error instanceof MachineApiError && error.status >= 400 && error.status < 500;
}

export function machinesQuery() {
  return queryOptions({
    queryKey: machinesKey,
    queryFn: ({ signal }): Promise<MachinesResponse> => machinesApi.list(signal),
    retry: (count, error) => !isFinal(error) && count < 2,
    refetchInterval: (query) =>
      isFinal(query.state.error) ? false : machinesRefetchMs(query.state.data),
  });
}

/** The machines the caller may see. Not read on the server: the page shows a placeholder first. */
export function useMachines() {
  return useQuery(machinesQuery());
}

/** While `on` (a sign-in panel is open), reads the list every 3 s, so a new login shows soon. */
export function useFastMachinesPoll(on: boolean): void {
  useQuery({
    ...machinesQuery(),
    refetchInterval: on ? MACHINES_FAST_MS : false,
    notifyOnChangeProps: [],
  });
}

/** An open sign-in's state, every 2 s until it ends. Null `loginId` reads nothing. */
export function signInStateQuery(machineId: string, loginId: string | null) {
  return queryOptions({
    queryKey: ["machines", "sign-in", machineId, loginId] as const,
    queryFn:
      loginId === null
        ? skipToken
        : async ({ client, signal }): Promise<SignInStateResponse> => {
            const state = await machinesApi.signInState(machineId, loginId, signal);
            // The supervisor wrote the new login's status before it said done.
            if (state.state === "done") void client.invalidateQueries({ queryKey: machinesKey });
            return state;
          },
    retry: (count, error) => !isFinal(error) && count < 3,
    refetchInterval: (query) =>
      isFinal(query.state.error) || signInEnded(query.state.data) ? false : SIGN_IN_POLL_MS,
    // A sign-in is read only while its panel shows it.
    gcTime: 0,
  });
}

function useInvalidateMachines(): () => Promise<void> {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: machinesKey });
}

/** Adds a machine. The new machine shows at once; the dialog shows errors itself. */
export function useCreateMachine() {
  const queryClient = useQueryClient();
  const invalidate = useInvalidateMachines();
  return useMutation({
    mutationFn: (body: CreateMachineBody) => machinesApi.create(body),
    onSuccess: (view) => {
      queryClient.setQueryData<MachinesResponse>(machinesKey, (data) =>
        data && !data.machines.some((machine) => machine.machineId === view.machineId)
          ? { ...data, machines: [...data.machines, view] }
          : data,
      );
    },
    onSettled: invalidate,
  });
}

export function useStartMachine() {
  const invalidate = useInvalidateMachines();
  return useMutation({
    mutationFn: (machineId: string) => machinesApi.start(machineId),
    onSettled: invalidate,
  });
}

export function useStopMachine() {
  const invalidate = useInvalidateMachines();
  return useMutation({
    mutationFn: (machineId: string) => machinesApi.stop(machineId),
    onSettled: invalidate,
  });
}

/** Deletes a machine; it leaves the list once the server has deleted it. */
export function useDeleteMachine() {
  const queryClient = useQueryClient();
  const invalidate = useInvalidateMachines();
  return useMutation({
    mutationFn: ({ machineId, name }: { machineId: string; name: string }) =>
      machinesApi.deleteMachine(machineId, name),
    onSuccess: (_ok, { machineId }) => {
      queryClient.setQueryData<MachinesResponse>(machinesKey, (data) =>
        data
          ? {
              ...data,
              machines: data.machines.filter((machine) => machine.machineId !== machineId),
            }
          : data,
      );
    },
    onSettled: invalidate,
  });
}

/** Renames a machine. The new name shows at once and rolls back if the server refuses. */
export function useRenameMachine() {
  const queryClient = useQueryClient();
  const invalidate = useInvalidateMachines();
  return useMutation({
    mutationFn: ({ machineId, name }: { machineId: string; name: string }) =>
      machinesApi.rename(machineId, name),
    onMutate: async ({ machineId, name }) => {
      await queryClient.cancelQueries({ queryKey: machinesKey });
      const before = queryClient.getQueryData<MachinesResponse>(machinesKey);
      if (before) {
        queryClient.setQueryData<MachinesResponse>(machinesKey, {
          ...before,
          machines: before.machines.map((machine) =>
            machine.machineId === machineId ? { ...machine, name } : machine,
          ),
        });
      }
      return { before };
    },
    onError: (_error, _args, context) => {
      if (context?.before) queryClient.setQueryData(machinesKey, context.before);
    },
    onSettled: invalidate,
  });
}
