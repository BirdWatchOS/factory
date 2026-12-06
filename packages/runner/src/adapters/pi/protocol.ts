// The Pi wire: RPC types exported by Pi's own package (D56). Types only: the runner starts
// `pi --mode rpc` from the harness snapshot and never loads this package at run time, so it is
// a devDependency. Pi's RpcClient cannot answer extension UI requests (our approval gate), so
// the JSON-lines client is our own. docs/server/runner.md.
export type {
  RpcCommand,
  RpcExtensionUIRequest,
  RpcExtensionUIResponse,
  RpcResponse,
  RpcSessionState,
} from "@earendil-works/pi-coding-agent";
