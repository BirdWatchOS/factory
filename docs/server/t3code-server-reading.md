# T3 Code server: what to read before we write

T3 Code's server is built on Effect and SQLite, so we copy only one file from it
(`checkpointing/Diffs.ts`, see [runner.md](./runner.md#vendored-diffsts)). The rest is worth
reading for its rules. Read the files in the git-ignored clone `_references/t3code` at
`cba2f06`, never edit it, and link what you used from our code:

```ts
// After t3code@cba2f06 apps/server/src/orchestration-v2/EventSink.ts (commitCommandEffect)
```

Paths are under `apps/server/src/`, at `cba2f06`. The list comes from a two-part review on
2026-12-06 (73 small server files one by one, then 30 core areas of orchestration, checkpoints,
streams, adapters and auth), checked by a second reviewer.

## Commands and durable intent (API, P28, rule 10)

| Read                                                                                      | Rule to take                                                                                                                                                                     |
| ----------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `orchestration-v2/EventSink.ts` (`commitCommandEffect`, `commitRejectedCommandEffect`)    | Reserve the receipt inside the transaction. Commit events, projections, effects and the final receipt together. Notify workers and subscribers only after the commit.            |
| `orchestration-v2/Orchestrator.ts` (`replayCommandReceipt`), `CommandReceiptStore.ts`     | On a retry, return the committed result. Reject a receipt that belongs to another session. We must also check P28's user, route and request hash, which T3's receipt does not.   |
| `orchestration-v2/EffectOutbox.ts` (recovery classes, `reconcileAfterProcessLoss`)        | Name which actions are bound to a process and which are safe to replay. After a process loss, retire the first kind and requeue only the second.                                 |
| `orchestration-v2/EffectWorker.ts` (`recoverPostSuccessSettlement`)                       | An action can succeed while recording its success fails. After that, retry only replay-safe work. Register cancellation before re-reading the stored cancellation state.         |
| `orchestration-v2/CommandPolicy.ts` (`resolveMessageDispatch`, `decideSteeringExecution`) | Input that arrives before the native turn starts or after it ends is queued, not steered. Then choose steer, queue or interrupt-and-restart by capability. Slash commands queue. |

## Turn end, saving and recovery (D22, D25, D33, 06)

| Read                                                                                                            | Rule to take                                                                                                                                                                                   |
| --------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `orchestration-v2/RunExecutionService.ts` (`writeFinalRunEvents`), `Orchestrator.ts` (`holdRunAwaitingCapture`) | Store the turn's outcome before capture, and gate the next turn on the capture. "The harness succeeded" does not mean "the workspace is saved" (D25).                                          |
| `orchestration-v2/CheckpointCaptureService.ts` (`execute`)                                                      | On a retry, recognize a capture already committed. After slow git work, re-read the turn's state under the lock before committing. Do not take its outcome rewrite: D25 outcomes never change. |
| `orchestration-v2/ProviderRuntimeRecoveryService.ts` (`rewindUnacceptedRuns`, `reconcileProjection`)            | Tell a prompt the harness never accepted apart from work that started. A stored approval card does not bring back its callback: expire requests nobody can answer any more.                    |
| `orchestration-v2/ProviderTurnStartService.ts` (`refusedBeforePrompt`, `outcomeUnknown`)                        | A failed start can mean "refused before running" or "ran but never replied". Retrying the second can run it twice. Keep D33's consumed acknowledgement; do not take T3's automatic retries.    |
| `orchestration-v2/ProviderTurnControlService.ts` (`interruptAndAwaitTerminal`)                                  | A restart waits until both the native turn and our attempt are finished. An interrupt acknowledgement alone is not enough (D22).                                                               |
| `orchestration-v2/RestartContinuation.ts`                                                                       | A continuation warns that side effects may already have happened, and respects Stop, pending approvals and duplicate ids. Its prompt is T3 product copy: write our own.                        |
| `orchestration-v2/ContextHandoffDelivery.ts` (`deliverContextHandoffs`)                                         | Store a "pending" marker before injecting a handoff. Finding one again means delivery is uncertain: an error, not a resend. Neutralize old slash commands (D24).                               |
| `orchestration-v2/ProviderSessionTransitionPolicy.ts`                                                           | The same harness type does not prove resume will work; the continuation identity must match too. Reject an unclassified model change.                                                          |
| `process/providerProcesses.ts`, `serverRuntimeStartup.ts`                                                       | Gate a child process until its ownership is recorded; check boot id and start time, not PIDs. Only matters if the runner can restart inside a surviving sandbox.                               |

## Checkpoints, diffs and bundles (04, D6)

| Read                                                                                                                  | Rule to take                                                                                                                                                                                        |
| --------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `orchestration-v2/CheckpointService.ts` (`checkpointRefForScopeOrdinal`), `vcs/GitVcsDriver.ts` (`captureCheckpoint`) | Capture through a private index, make a synthetic commit, publish a hidden ref, never move the user's branch. Watch `assume-unchanged` and `skip-worktree`: they hide edits.                        |
| `checkpointing/CheckpointStore.ts` (`previousCheckpointRef`, `seenAt`, `listAuthoredPaths`)                           | A turn's diff starts at the previous checkpoint. A late snapshot must not postdate later commits. `listAuthoredPaths` separates the turn's own work from pulled-in changes.                         |
| `checkpointing/CheckpointDiffQuery.ts` (`patchBetween`, `getTurnDiff`)                                                | Resolve explicit endpoints and report missing ranges; never swap in the current HEAD. Bound patch bytes; batch paths, both sides of a rename included.                                              |
| `peer/handoff/HandoffGit.ts` (`requirePortableTree`, pack, apply)                                                     | Check HEAD and the staged snapshot for submodules and LFS; capture with `':/'`; enforce a size limit; verify prerequisites and identity on restore. Keep the staged/unstaged split, which T3 loses. |
| `orchestration-v2/CheckpointRollbackService.ts`, `provider/CodexThreadRevert.ts`                                      | For "rollback later": check the restore target before touching the native conversation. Codex revert finds a stable kept-turn id, not a relative count.                                             |

## Events, items and streams (07, 08)

| Read                                                                                   | Rule to take                                                                                                                                                                            |
| -------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `orchestration-v2/ProviderEventIngestor.ts`, `ProjectionStore.ts` (item upserts)       | Store whole current items keyed by stable ids and replace them. Bound file-change content; strip image bytes we do not serve. A repeated whole-item update must not append text twice.  |
| `orchestration-v2/ProviderCommitBatch.ts` (`barrier`, `consume`)                       | A turn end, stream failure or EOF must come after that stream's earlier item updates. Same rule for the runner's batches.                                                               |
| `orchestration-v2/Adapters/ProviderTextDeltaCoalescer.ts` (`complete`, `flushTurn`)    | A final-text payload replaces the collected deltas, even when empty. Map it to `item.text_appended` plus an upsert without appending the final text twice.                              |
| `orchestration-v2/ProviderSessionManager.ts` (`startEventPump`), `CommandOutputHub.ts` | Divert raw command output before storing events, bound the tails, switch to the stored output when it ends. A slow viewer must not hold up terminal events.                             |
| `orchestration-v2/EventSink.ts` (`commitThenPublishNow`)                               | Publish in commit order, or a client can skip an earlier event. Our session-row lock and committed-row reads already give this; keep it across writers.                                 |
| `orchestration-v2/ThreadStream.ts` (`decideThreadResume`), `LiveStreamBudget.ts`       | Bound replay by count and bytes; send a snapshot when the cursor is ahead or too far behind. Subscribe before reading the high-water mark, so no event falls in the gap.                |
| `orchestration-v2/ThreadLiveEventCoalescer.ts`, `threadHistoryPaging.ts`               | A replacement keeps its later position. History pages need row and byte limits; one turn can hold huge output.                                                                          |
| `orchestration-v2/ProjectionMaintenance.ts` (`pruneEventStore`)                        | Publish the "pruned through" boundary before deleting rows, so a reconnecting client gets a snapshot, never a partial replay. Receipts outlive pruned events.                           |
| `persistence/OrchestrationEventStore.ts` (`catchUpApplicationEvents`)                  | Page over raw rows before filtering unknown event types, so a page of unknown types cannot end replay early. Matters for expand-then-contract deploys.                                  |
| `eventStreamResponse.ts`                                                               | Heartbeat comments; no caching, transforming or buffering headers (`no-store`, `no-transform`, `x-accel-buffering: no`). Do not copy its policy of dropping events that fail to encode. |

## Harness adapters (05)

| Read                                                                                                                           | Rule to take                                                                                                                                                                                      |
| ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `orchestration-v2/Adapters/ClaudeAdapterV2.ts` (`terminalStatusFromResult`, `resumeThread`)                                    | A "success" result can carry an API failure (429, 529); an abort reason overrides success. Reject a missing imported conversation instead of starting empty under the old id.                     |
| `ClaudeAdapterV2.ts` (`awaitClaudeApprovalDecision`, `canUseToolEffect`, `interruptTurn`)                                      | Deny tools when no turn is active; handle already-aborted signals; remove pending callbacks on cancel. An interrupt timeout leaves the turn open: never report a confirmed stop.                  |
| `provider/Drivers/ClaudeHome.ts`                                                                                               | Strip inherited parent-Claude environment variables, or a spawned `claude` joins another session. A symlinked home shares sessions.                                                               |
| `provider/ClaudeCodeModelRoutes.ts`                                                                                            | A discovered model id is valid only where model settings match the probe's; project settings can redirect an alias. Lower priority.                                                               |
| `orchestration-v2/Adapters/CodexAdapterV2.ts` (`resumeThread`, `interruptTurn`)                                                | Resume with `excludeTurns`. Keep ownership when a response is lost. A repeated Stop reuses the waiting completion instead of stranding the first caller.                                          |
| `CodexAdapterV2.ts` (command approval handler, `respondToRuntimeRequest`)                                                      | Bind each approval to the active turn and the native request id; clean up waiters; reject answers missing a decision. Network approvals stay separate.                                            |
| `provider/codexLaunchArgs.ts`, `provider/CodexDeveloperInstructions.ts`, `provider/CodexManagedErrors.ts`                      | Launch arguments; Codex truncates `additionalContext` values over 4,000 bytes; structured error codes for usage limits versus invalid credentials (13). Leave T3's prompt copy.                   |
| `orchestration-v2/ProviderAdapterRegistry.ts` (wrapped `openSession`)                                                          | Do not open a harness while its credential is changing, including other instances sharing that credential (13).                                                                                   |
| `provider/acp/AntigravityAcpSupport.ts`, `orchestration-v2/Adapters/AntigravityAdapterV2.ts`                                   | A rejected native mode needs an enforcing gate; renaming it is not enough. Loading history can replay tools; cancel can kill commands after the prompt ends.                                      |
| `provider/acp/AntigravityTurnOutcome.ts`, `provider/acp/AntigravitySessionFiles.ts`, `provider/acp/AntigravityProfilePaths.ts` | Antigravity reports an API failure as chat text plus `end_turn`: read only the current prompt's steps. It may store resolved paths (`/private/var`); read session files after the process closes. |
| `orchestration-v2/Adapters/claudeWorkflowProgress.ts`, `orchestration-v2/assistantStreaming.ts`                                | Subagent states never go backwards. Markdown-boundary splitting and idle flush for streamed text.                                                                                                 |

## Attachments, auth and secrets (08, 10, 13)

| Read                                                                                                                                            | Rule to take                                                                                                                                               |
| ----------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `assets/AttachmentUpload.ts`, `orchestration-v2/AttachmentClaims.ts`                                                                            | Check token expiry and the real byte count. Never replace a published attachment with other bytes. Delete claimed data only before dispatch.               |
| `attachmentPaths.ts`, `attachmentStore.ts`                                                                                                      | Keep files inside the attachment root; changed bytes get a new identity. A normalized path is not an authorization check.                                  |
| `auth/RpcAuthorization.ts` (`requiredScopeForRpcMethod`), `auth/http.ts` (`authenticateMediaRequest`)                                           | Declare authorization for every operation and fail closed for an undeclared one. Protect media and output reads, not only commands.                        |
| `provider/CodexManagedRuntime.ts`, `provider/CodexChatGptAuth.ts`, `provider/CodexChatGptSessionLock.ts`, `provider/CodexManagedTokenBroker.ts` | For the token broker: keep the provider id stable across resume; reject a changed account; serialize refresh; store rotated tokens before honoring cancel. |
| `provider/Drivers/CodexHomeLayout.ts`, `secrets/settingsSecretValue.ts`                                                                         | Keep conversation state apart from auth files. A credential reference that fails to resolve fails closed; never pick another account.                      |
| `mcpServerSecrets.ts`, `feedback/scrubFeedback.ts`, `scheduledTasks/webhookTemplate.ts`                                                         | Keep stored secrets apart from what clients see. Explicit redaction of known secrets. Frame untrusted webhook input (phase 3 triggers).                    |

## Not worth reading for Hatchery

Desktop, CLI, cloud relay, speech, preview, usage pricing and aggregation, PR review guides,
document extraction, delegated tasks and migrations. They serve features Hatchery does not
plan.
