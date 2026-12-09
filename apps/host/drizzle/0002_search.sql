-- Full-text index of page titles and bodies. Drizzle has no FTS5 support, so
-- this migration is hand-written. The host fills `body` from each page's Yjs
-- document; triggers keep titles and deletions in step with `pages`.
CREATE VIRTUAL TABLE `page_search` USING fts5(
	`page_id` UNINDEXED,
	`title`,
	`body`,
	tokenize = 'unicode61 remove_diacritics 2',
	prefix = '2 3'
);
--> statement-breakpoint
CREATE TRIGGER `pages_search_insert` AFTER INSERT ON `pages` BEGIN
	INSERT INTO `page_search` (`page_id`, `title`, `body`) VALUES (new.`id`, new.`title`, '');
END;
--> statement-breakpoint
CREATE TRIGGER `pages_search_rename` AFTER UPDATE OF `title` ON `pages` BEGIN
	UPDATE `page_search` SET `title` = new.`title` WHERE `page_id` = new.`id`;
END;
--> statement-breakpoint
CREATE TRIGGER `pages_search_delete` AFTER DELETE ON `pages` BEGIN
	DELETE FROM `page_search` WHERE `page_id` = old.`id`;
END;
--> statement-breakpoint
INSERT INTO `page_search` (`page_id`, `title`, `body`) SELECT `id`, `title`, '' FROM `pages`;
