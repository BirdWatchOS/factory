// The index of the status_changed sort (migrations/0013_task_status_changed_index.sql): one status
// group's page, as lib/reads.ts listTasks asks for it (one status with =, since any() of a list
// cannot use the index's order), reads in order from the index, without sorting every task of
// that status. A plan on an empty table, with the scans that ignore order turned off, shows what
// the index can serve.
import { expect, test } from "vitest";

import { newTest } from "./test/setup";

test("a status group's page in the status_changed sort reads in order from its index", async () => {
  const t = await newTest();
  await t.pglite.exec("set enable_seqscan = off; set enable_bitmapscan = off");
  const plan = async (status: string) =>
    (
      await t.pglite.query<{ "QUERY PLAN": string }>(
        `explain select t.* from tasks t
         where t.board_id = '00000000-0000-0000-0000-000000000001'::uuid and ${status}
         order by coalesce(t.status_changed_at, t.created_at) desc, t.n desc limit 51`,
      )
    ).rows
      .map((row) => row["QUERY PLAN"])
      .join("\n");
  const one = await plan("t.status = 'done'");
  expect(one).toContain("tasks_board_status_changed");
  expect(one).not.toMatch(/\bSort\b/);
});
