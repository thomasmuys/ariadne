CREATE TABLE `daily_notes` (
	`date` text PRIMARY KEY NOT NULL,
	`page_id` text NOT NULL,
	FOREIGN KEY (`page_id`) REFERENCES `pages`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `daily_notes_page_id_unique` ON `daily_notes` (`page_id`);--> statement-breakpoint
ALTER TABLE `tasks` ADD `done_at` text;
--> statement-breakpoint
UPDATE `tasks` SET `done_at` = `updated_at` WHERE `status` = 'done';
