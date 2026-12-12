-- Keep the existing FTS rows, including bodies and properties already read
-- from pages. FTS5 can't index the text ids, so map them to its rowids (#886).
-- INTEGER PRIMARY KEY keeps the numbers stable across VACUUM, unlike the
-- implicit rowids of pages and conversations.
CREATE TABLE `page_search_rows` (
	`row` integer PRIMARY KEY,
	`id` text NOT NULL UNIQUE
);
--> statement-breakpoint
INSERT INTO `page_search_rows` (`row`, `id`)
	SELECT `rowid`, `page_id` FROM `page_search`;
--> statement-breakpoint
DROP TRIGGER `pages_search_insert`;
--> statement-breakpoint
DROP TRIGGER `pages_search_rename`;
--> statement-breakpoint
DROP TRIGGER `pages_search_delete`;
--> statement-breakpoint
CREATE TRIGGER `pages_search_insert` AFTER INSERT ON `pages` BEGIN
	INSERT INTO `page_search_rows` (`id`) VALUES (new.`id`);
	INSERT INTO `page_search` (`rowid`, `page_id`, `title`, `body`)
	VALUES (last_insert_rowid(), new.`id`, new.`title`, '');
END;
--> statement-breakpoint
CREATE TRIGGER `pages_search_rename` AFTER UPDATE OF `title` ON `pages` BEGIN
	UPDATE `page_search` SET `title` = new.`title`
	WHERE `rowid` = (SELECT `row` FROM `page_search_rows` WHERE `id` = new.`id`);
END;
--> statement-breakpoint
CREATE TRIGGER `pages_search_delete` AFTER DELETE ON `pages` BEGIN
	DELETE FROM `page_search`
	WHERE `rowid` = (SELECT `row` FROM `page_search_rows` WHERE `id` = old.`id`);
	DELETE FROM `page_search_rows` WHERE `id` = old.`id`;
END;
--> statement-breakpoint
CREATE TABLE `conversation_search_rows` (
	`row` integer PRIMARY KEY,
	`id` text NOT NULL UNIQUE
);
--> statement-breakpoint
INSERT INTO `conversation_search_rows` (`row`, `id`)
	SELECT `rowid`, `conversation_id` FROM `conversation_search`;
--> statement-breakpoint
DROP TRIGGER `conversations_search_insert`;
--> statement-breakpoint
DROP TRIGGER `conversations_search_rename`;
--> statement-breakpoint
DROP TRIGGER `conversations_search_delete`;
--> statement-breakpoint
CREATE TRIGGER `conversations_search_insert` AFTER INSERT ON `conversations` BEGIN
	INSERT INTO `conversation_search_rows` (`id`) VALUES (new.`id`);
	INSERT INTO `conversation_search` (`rowid`, `conversation_id`, `title`)
	VALUES (last_insert_rowid(), new.`id`, new.`title`);
END;
--> statement-breakpoint
CREATE TRIGGER `conversations_search_rename` AFTER UPDATE OF `title` ON `conversations` BEGIN
	UPDATE `conversation_search` SET `title` = new.`title`
	WHERE `rowid` = (SELECT `row` FROM `conversation_search_rows` WHERE `id` = new.`id`);
END;
--> statement-breakpoint
CREATE TRIGGER `conversations_search_delete` AFTER DELETE ON `conversations` BEGIN
	DELETE FROM `conversation_search`
	WHERE `rowid` = (SELECT `row` FROM `conversation_search_rows` WHERE `id` = old.`id`);
	DELETE FROM `conversation_search_rows` WHERE `id` = old.`id`;
END;
