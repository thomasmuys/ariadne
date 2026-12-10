ALTER TABLE `pages` ADD `icon` text DEFAULT '' NOT NULL;--> statement-breakpoint
DROP VIEW `live_pages`;--> statement-breakpoint
CREATE VIEW `live_pages` AS select "id", "parent_id", "title", "icon", "position", "is_template", "project_id", "created_at", "updated_at", "trashed_at", "trashed_parent_id" from "pages" where "pages"."trashed_at" is null;