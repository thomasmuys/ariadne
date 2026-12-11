-- A changed description goes to the end of `task_search_stale` (a new rowid)
-- even when it already waits there, so a search reads the descriptions
-- changed last first and leaves a large backlog to the background (#706).
DROP TRIGGER `task_docs_search_insert`;
--> statement-breakpoint
DROP TRIGGER `task_docs_search_update`;
--> statement-breakpoint
CREATE TRIGGER `task_docs_search_insert` AFTER INSERT ON `task_docs` BEGIN
	INSERT OR REPLACE INTO `task_search_stale` (`task_id`) VALUES (new.`task_id`);
END;
--> statement-breakpoint
CREATE TRIGGER `task_docs_search_update` AFTER UPDATE OF `state` ON `task_docs` BEGIN
	INSERT OR REPLACE INTO `task_search_stale` (`task_id`) VALUES (new.`task_id`);
END;
