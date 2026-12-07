// The two schemas the vendored sidebar stores its state with. Stands in for `effect/Schema`,
// the schema library T3 Code uses: the sync script points `import * as Schema from
// "effect/Schema"` here (importMap in vendor/t3code/manifest.jsonc). Factory does not install
// Effect, and the copies use only `Schema.Boolean`, `Schema.Finite` and the `Codec` type
// (through the local-storage stand-in, ./local-storage.ts).
// After t3code@cba2f06 apps/web/src/components/ui/sidebar.tsx (its Schema use)

/** Checks a value read back from storage, and shapes a value before it is stored. */
export interface Codec<T, E = T> {
  /** Returns `input` as a T, or throws a TypeError when it is not one. */
  readonly decodeUnknown: (input: unknown) => T;
  /** Returns the stored shape of `value`, or throws a TypeError when it is not valid. */
  readonly encode: (value: T) => E;
}

function describe(input: unknown): string {
  return input === null ? "null" : typeof input;
}

const BooleanCodec: Codec<boolean> = {
  decodeUnknown(input) {
    if (typeof input !== "boolean") {
      throw new TypeError(`Expected a boolean, got ${describe(input)}.`);
    }
    return input;
  },
  encode: (value) => value,
};

function finite(input: unknown): number {
  if (typeof input !== "number" || !Number.isFinite(input)) {
    throw new TypeError(`Expected a finite number, got ${describe(input)}.`);
  }
  return input;
}

const FiniteCodec: Codec<number> = {
  decodeUnknown: finite,
  encode: finite,
};

// Exported under upstream's names, which shadow globals only for code that imports them.
export { BooleanCodec as Boolean, FiniteCodec as Finite };
