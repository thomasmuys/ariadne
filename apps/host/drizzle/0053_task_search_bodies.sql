-- Task descriptions join the word index, so the agents' `search_tasks` and the
-- search palette find the same tasks without loading them all. FTS5 tables
-- can't gain a column, so `task_search` is made again; the `tasks_search_*`
-- triggers of 0052 keep working, since they name the table, not its columns.
-- A description is Yjs, which SQL can't read: triggers on `task_docs` list the
-- tasks whose description changed in `task_search_stale`, and the host reads
-- those into `body` before it searches. Every description starts stale.
DROP TABLE `task_search`;
--> statement-breakpoint
CREATE VIRTUAL TABLE `task_search` USING fts5(
	`task_id` UNINDEXED,
	`title`,
	`body`,
	tokenize = 'unicode61 remove_diacritics 2',
	prefix = '2 3'
);
--> statement-breakpoint
INSERT INTO `task_search` (`task_id`, `title`) SELECT `id`, `title` FROM `tasks`;
--> statement-breakpoint
CREATE TABLE `task_search_stale` (
	`task_id` text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
INSERT INTO `task_search_stale` (`task_id`) SELECT `task_id` FROM `task_docs`;
--> statement-breakpoint
CREATE TRIGGER `task_docs_search_insert` AFTER INSERT ON `task_docs` BEGIN
	INSERT OR IGNORE INTO `task_search_stale` (`task_id`) VALUES (new.`task_id`);
END;
--> statement-breakpoint
CREATE TRIGGER `task_docs_search_update` AFTER UPDATE OF `state` ON `task_docs` BEGIN
	INSERT OR IGNORE INTO `task_search_stale` (`task_id`) VALUES (new.`task_id`);
END;
