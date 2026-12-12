ALTER TABLE `page_versions` ADD `properties` text;--> statement-breakpoint
-- Search finds a database row by its properties' text too (#935): the word
-- index gets a `properties` column. FTS5 can't add a column, so the table is
-- made again; its triggers name it only when they run, so they stay. The host
-- fills `body` and `properties` again at its next start (body index version 3).
DROP TABLE `page_search`;
--> statement-breakpoint
CREATE VIRTUAL TABLE `page_search` USING fts5(
	`page_id` UNINDEXED,
	`title`,
	`body`,
	`properties`,
	tokenize = 'unicode61 remove_diacritics 2',
	prefix = '2 3'
);
--> statement-breakpoint
INSERT INTO `page_search` (`page_id`, `title`, `body`, `properties`) SELECT `id`, `title`, '', '' FROM `pages`;
