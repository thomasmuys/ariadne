-- Word index of chat conversations, the way `page_search` indexes pages:
-- each conversation's title, and the text of its messages one per line, so
-- the search palette finds a conversation by what was said in it. Drizzle
-- has no FTS5 support, so this migration is hand-written; triggers keep
-- the index in step with `conversations` and `conversation_messages`.
CREATE VIRTUAL TABLE `conversation_search` USING fts5(
	`conversation_id` UNINDEXED,
	`title`,
	`body`,
	tokenize = 'unicode61 remove_diacritics 2',
	prefix = '2 3'
);
--> statement-breakpoint
CREATE TRIGGER `conversations_search_insert` AFTER INSERT ON `conversations` BEGIN
	INSERT INTO `conversation_search` (`conversation_id`, `title`, `body`)
	VALUES (new.`id`, new.`title`, '');
END;
--> statement-breakpoint
CREATE TRIGGER `conversations_search_rename` AFTER UPDATE OF `title` ON `conversations` BEGIN
	UPDATE `conversation_search` SET `title` = new.`title`
	WHERE `conversation_id` = new.`id`;
END;
--> statement-breakpoint
CREATE TRIGGER `conversations_search_delete` AFTER DELETE ON `conversations` BEGIN
	DELETE FROM `conversation_search` WHERE `conversation_id` = old.`id`;
END;
--> statement-breakpoint
CREATE TRIGGER `conversation_messages_search_insert` AFTER INSERT ON `conversation_messages` BEGIN
	UPDATE `conversation_search`
	SET `body` = CASE WHEN `body` = '' THEN new.`text` ELSE `body` || char(10) || new.`text` END
	WHERE `conversation_id` = new.`conversation_id`;
END;
--> statement-breakpoint
CREATE TRIGGER `conversation_messages_search_delete` AFTER DELETE ON `conversation_messages` BEGIN
	UPDATE `conversation_search`
	SET `body` = coalesce((
		SELECT group_concat(`text`, char(10)) FROM (
			SELECT `text` FROM `conversation_messages`
			WHERE `conversation_id` = old.`conversation_id` ORDER BY `id`
		)
	), '')
	WHERE `conversation_id` = old.`conversation_id`;
END;
--> statement-breakpoint
INSERT INTO `conversation_search` (`conversation_id`, `title`, `body`)
SELECT c.`id`, c.`title`, coalesce((
	SELECT group_concat(`text`, char(10)) FROM (
		SELECT m.`text` FROM `conversation_messages` m
		WHERE m.`conversation_id` = c.`id` ORDER BY m.`id`
	)
), '')
FROM `conversations` c;
