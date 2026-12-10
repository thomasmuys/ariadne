ALTER TABLE `pages` ADD `trashed_at` text;--> statement-breakpoint
ALTER TABLE `pages` ADD `trashed_parent_id` text;--> statement-breakpoint
CREATE INDEX `pages_trashed` ON `pages` (`trashed_at`);--> statement-breakpoint
-- Pages in the tree, without those in the trash, for raw SQL queries.
CREATE VIEW `live_pages` AS SELECT * FROM `pages` WHERE `trashed_at` IS NULL;
