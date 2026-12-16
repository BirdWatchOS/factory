-- Auto-continue (apps/factory/src/workflows/chat-turn.ts): when a chat turn reaches the chat turn
-- time limit, its workflow run starts the next chat turn with "Continue where you left off.", at
-- most continue_limit times in a row. The person sets it for each session; 0 turns it off.
alter table harness_sessions
  add column continue_limit integer not null default 3
  constraint harness_sessions_continue_limit check (continue_limit between 0 and 10);
