ALTER TABLE `pages` ADD `trashed_at` text;--> statement-breakpoint
ALTER TABLE `pages` ADD `trashed_parent_id` text;--> statement-breakpoint
CREATE INDEX `pages_trashed` ON `pages` (`trashed_at`);--> statement-breakpoint
CREATE VIEW `live_pages` AS select "id", "parent_id", "title", "position", "is_template", "project_id", "created_at", "updated_at", "trashed_at", "trashed_parent_id" from "pages" where "pages"."trashed_at" is null;