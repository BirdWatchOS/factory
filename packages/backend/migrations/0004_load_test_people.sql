-- Load-test people (docs/plans/board/12-completeness.md#the-quality-bar): the people of the
-- load-test board `load` on the dev database. load_board_id names the one board where such a
-- person is listed. Mention suggestions, pickers, everyone channels, adding members, @handle
-- mentions, board.actors and Settings -> People leave them out elsewhere (listedOn and
-- actorListedOn in src/lib/people.ts). Their addresses use the reserved .invalid domain, and
-- emails.ts never sends to one. The foreign key has no cascade, so the board cannot be deleted
-- while its people exist: removing the board deletes its people first.
alter table people
  add column load_board_id uuid references boards (id),
  add constraint people_load_email
    check (load_board_id is null or email like '%@load.invalid');
create index people_load_board on people (load_board_id) where load_board_id is not null;
