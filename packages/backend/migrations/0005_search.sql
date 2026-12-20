-- Search that matches every word (src/lib/search.ts): a query's words may match in a message's
-- title or its text, so both are one vector, the title weighted A and the text D, with ASCII
-- punctuation as spaces. Queries must use this exact expression (SEARCH_VECTOR) and
-- `deleted = false` for Postgres to use the index. The two older indexes, messages_search_title
-- and messages_search_text, stay until the search that uses them is gone from production.
-- The build holds writes to messages until it ends (a migration runs in a transaction, so not
-- concurrently); more memory for this transaction alone makes it shorter.
set local maintenance_work_mem = '256MB';
create index messages_search on messages using gin ((
  setweight(to_tsvector('simple', regexp_replace(coalesce(title, ''), '[[:punct:]]+', ' ', 'g')), 'A')
  || setweight(to_tsvector('simple', regexp_replace(text, '[[:punct:]]+', ' ', 'g')), 'D')
)) where deleted = false;
