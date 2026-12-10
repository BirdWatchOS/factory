# code-overlay

Our own whole files, copied into `code/` by `pnpm code pull` after the upstream files and before
the patches (`scripts/code/sync.ts`). Paths here mirror paths in `code/`. Keep upstream files
unchanged where we can: put new logic here and hook it in with a one-line patch.

What each file does is listed in [docs/code](../../../docs/code/README.md#our-changes). Their tests
are in [code-tests](../code-tests/): everything in this folder but this page is copied into
`code/`, which has no tests.
