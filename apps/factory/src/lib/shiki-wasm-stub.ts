// Stand-in for "shiki/wasm". Streamdown's code plugin highlights with Shiki's JavaScript regex
// engine, so the WebAssembly engine is never used; without this stand-in the server build tries
// to bundle onig.wasm and fails.
export default function wasmNotBundled(): never {
  throw new Error(
    "Shiki's WebAssembly engine is not bundled in Factory; use the JavaScript engine.",
  );
}
