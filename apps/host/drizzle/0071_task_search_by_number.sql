-- `task_search` keeps each task's row under the task's number (its rowid),
-- so the triggers and the host find that row at once. Looked up by
-- `task_id`, which FTS5 can't index, every update read all the rows: at
-- 10,000 tasks, 1.5 ms per title change, and 15 s of the host's time to
-- read a backlog of descriptions into the index after an import (#870).
-- Hand-written, like 0052: the rows move to a new table with their text,
-- so nothing is read again, and the triggers are made anew.
DROP TRIGGER `tasks_search_insert`;
--> statement-breakpoint
DROP TRIGGER `tasks_search_rename`;
--> statement-breakpoint
DROP TRIGGER `tasks_search_delete`;
--> statement-breakpoint
CREATE VIRTUAL TABLE `task_search_by_number` USING fts5(
	`task_id` UNINDEXED,
	`title`,
	`body`,
	tokenize = 'unicode61 remove_diacritics 2',
	prefix = '2 3'
);
--> statement-breakpoint
-- Read `task_search` once and look each task up by its id: the other way
-- round would scan it once per task. One row per task, whatever was there.
INSERT INTO `task_search_by_number` (`rowid`, `task_id`, `title`, `body`)
	SELECT `t`.`number`, `t`.`id`, `t`.`title`, max(`s`.`body`)
	FROM `task_search` AS `s` CROSS JOIN `tasks` AS `t` ON `t`.`id` = `s`.`task_id`
	GROUP BY `t`.`id`;
--> statement-breakpoint
-- A task the index missed gets its row, its description read again.
INSERT INTO `task_search_by_number` (`rowid`, `task_id`, `title`)
	SELECT `number`, `id`, `title` FROM `tasks`
	WHERE `id` NOT IN (SELECT `task_id` FROM `task_search_by_number`);
--> statement-breakpoint
INSERT OR REPLACE INTO `task_search_stale` (`task_id`)
	SELECT `t`.`id` FROM `tasks` AS `t` JOIN `task_docs` AS `d` ON `d`.`task_id` = `t`.`id`
	WHERE `t`.`number` IN (SELECT `rowid` FROM `task_search_by_number` WHERE `body` IS NULL)
	AND `t`.`id` NOT IN (SELECT `task_id` FROM `task_search_stale`);
--> statement-breakpoint
DROP TABLE `task_search`;
--> statement-breakpoint
ALTER TABLE `task_search_by_number` RENAME TO `task_search`;
--> statement-breakpoint
CREATE TRIGGER `tasks_search_insert` AFTER INSERT ON `tasks` BEGIN
	INSERT INTO `task_search` (`rowid`, `task_id`, `title`) VALUES (new.`number`, new.`id`, new.`title`);
END;
--> statement-breakpoint
CREATE TRIGGER `tasks_search_rename` AFTER UPDATE OF `title` ON `tasks` BEGIN
	UPDATE `task_search` SET `title` = new.`title` WHERE `rowid` = new.`number`;
END;
--> statement-breakpoint
CREATE TRIGGER `tasks_search_delete` AFTER DELETE ON `tasks` BEGIN
	DELETE FROM `task_search` WHERE `rowid` = old.`number`;
END;
