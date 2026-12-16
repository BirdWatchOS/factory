/**
 * What the web app shows and checks about each harness: its model provider, the models a person
 * can pick and the auth methods it supports. Safe for the browser: it imports nothing at runtime.
 */
import type { AuthMethod } from "../generic/types.ts";

export interface HarnessInfo {
  id: "claude-code";
  label: string;
  /** The model provider whose models the harness calls. */
  modelProvider: "anthropic";
  /** id is a name the harness accepts for its --model setting; label is what a person sees. */
  models: readonly { id: string; label: string }[];
  /** The id of the model a new session uses unless the person picks another. */
  defaultModel: string;
  authMethods: readonly AuthMethod[];
}

/**
 * Claude Code. The model ids are aliases Claude Code resolves to the latest model of each kind
 * (its --help, checked on 2026-12-15 with Claude Code 2.1.346).
 */
export const CLAUDE_CODE: HarnessInfo = {
  id: "claude-code",
  label: "Claude Code",
  modelProvider: "anthropic",
  models: [
    { id: "opus", label: "Claude Opus" },
    { id: "sonnet", label: "Claude Sonnet" },
  ],
  defaultModel: "opus",
  authMethods: ["api_key", "subscription"],
};

export const HARNESSES: readonly HarnessInfo[] = [CLAUDE_CODE];

/** True when harness is a known harness id and model is one of its models' ids. */
export function isKnownModel(harness: string, model: string): boolean {
  return HARNESSES.some(
    (info) => info.id === harness && info.models.some((entry) => entry.id === model),
  );
}
