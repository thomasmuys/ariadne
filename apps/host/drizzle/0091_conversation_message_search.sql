-- Word index of chat conversations by message, the way `run_search` indexes
-- runs: `conversation_search` keeps only titles now, and
-- `conversation_message_search` a row for each message under the message's
-- own id (its rowid). A search can then say which message matched and open
-- there, and adding a message no longer rewrites the conversation's whole
-- text. A conversation matches when every word is in its title or one of its
-- messages (`ConversationSearch`). Drizzle has no FTS5 support, so this
-- migration is hand-written; triggers keep both in step with
-- `conversations` and `conversation_messages`, and deleting a conversation
-- deletes its messages by cascade, which fires their delete trigger.
DROP TRIGGER IF EXISTS `conversation_messages_search_insert`;
--> statement-breakpoint
DROP TRIGGER IF EXISTS `conversation_messages_search_delete`;
--> statement-breakpoint
DROP TRIGGER IF EXISTS `conversations_search_insert`;
--> statement-breakpoint
DROP TRIGGER IF EXISTS `conversations_search_rename`;
--> statement-breakpoint
DROP TRIGGER IF EXISTS `conversations_search_delete`;
--> statement-breakpoint
DROP TABLE IF EXISTS `conversation_search`;
--> statement-breakpoint
CREATE VIRTUAL TABLE `conversation_search` USING fts5(
	`conversation_id` UNINDEXED,
	`title`,
	tokenize = 'unicode61 remove_diacritics 2',
	prefix = '2 3'
);
--> statement-breakpoint
CREATE VIRTUAL TABLE `conversation_message_search` USING fts5(
	`conversation_id` UNINDEXED,
	`text`,
	tokenize = 'unicode61 remove_diacritics 2',
	prefix = '2 3'
);
--> statement-breakpoint
CREATE TRIGGER `conversations_search_insert` AFTER INSERT ON `conversations` BEGIN
	INSERT INTO `conversation_search` (`conversation_id`, `title`)
	VALUES (new.`id`, new.`title`);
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
	INSERT INTO `conversation_message_search` (`rowid`, `conversation_id`, `text`)
	VALUES (new.`id`, new.`conversation_id`, new.`text`);
END;
--> statement-breakpoint
CREATE TRIGGER `conversation_messages_search_update` AFTER UPDATE OF `text` ON `conversation_messages` BEGIN
	UPDATE `conversation_message_search` SET `text` = new.`text`
	WHERE `rowid` = new.`id`;
END;
--> statement-breakpoint
CREATE TRIGGER `conversation_messages_search_delete` AFTER DELETE ON `conversation_messages` BEGIN
	DELETE FROM `conversation_message_search` WHERE `rowid` = old.`id`;
END;
--> statement-breakpoint
INSERT INTO `conversation_search` (`conversation_id`, `title`)
SELECT `id`, `title` FROM `conversations`;
--> statement-breakpoint
INSERT INTO `conversation_message_search` (`rowid`, `conversation_id`, `text`)
SELECT `id`, `conversation_id`, `text` FROM `conversation_messages`;
