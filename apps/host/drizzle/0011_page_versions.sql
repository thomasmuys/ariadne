CREATE TABLE `page_versions` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`page_id` text NOT NULL,
	`created_at` text NOT NULL,
	`author` text NOT NULL,
	`restored_from` text,
	`state` blob NOT NULL,
	`snapshot` blob NOT NULL,
	FOREIGN KEY (`page_id`) REFERENCES `pages`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `page_versions_page` ON `page_versions` (`page_id`,`id`);