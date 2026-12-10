-- Word index of task titles, the way `page_search` indexes pages, so the
-- search palette asks the host for a few tasks instead of loading them all.
-- Drizzle has no FTS5 support, so this migration is hand-written; triggers
-- keep the index in step with `tasks`.
CREATE VIRTUAL TABLE `task_search` USING fts5(
	`task_id` UNINDEXED,
	`title`,
	tokenize = 'unicode61 remove_diacritics 2',
	prefix = '2 3'
);
--> statement-breakpoint
CREATE TRIGGER `tasks_search_insert` AFTER INSERT ON `tasks` BEGIN
	INSERT INTO `task_search` (`task_id`, `title`) VALUES (new.`id`, new.`title`);
END;
--> statement-breakpoint
CREATE TRIGGER `tasks_search_rename` AFTER UPDATE OF `title` ON `tasks` BEGIN
	UPDATE `task_search` SET `title` = new.`title` WHERE `task_id` = new.`id`;
END;
--> statement-breakpoint
CREATE TRIGGER `tasks_search_delete` AFTER DELETE ON `tasks` BEGIN
	DELETE FROM `task_search` WHERE `task_id` = old.`id`;
END;
--> statement-breakpoint
INSERT INTO `task_search` (`task_id`, `title`) SELECT `id`, `title` FROM `tasks`;
