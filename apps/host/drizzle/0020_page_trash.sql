ALTER TABLE `pages` ADD `trashed_at` text;--> statement-breakpoint
ALTER TABLE `pages` ADD `trashed_parent_id` text;--> statement-breakpoint
CREATE INDEX `pages_trashed` ON `pages` (`trashed_at`);