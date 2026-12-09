CREATE TABLE `semantic_chunks` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`kind` text NOT NULL,
	`item_id` text NOT NULL,
	`text` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `semantic_chunks_item` ON `semantic_chunks` (`kind`,`item_id`);--> statement-breakpoint
CREATE TABLE `semantic_items` (
	`kind` text NOT NULL,
	`item_id` text NOT NULL,
	`title` text NOT NULL,
	`hash` text NOT NULL,
	PRIMARY KEY(`kind`, `item_id`)
);
