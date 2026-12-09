CREATE TABLE `task_mentions` (
	`page_id` text NOT NULL,
	`task_id` text NOT NULL,
	PRIMARY KEY(`page_id`, `task_id`),
	FOREIGN KEY (`page_id`) REFERENCES `pages`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `task_mentions_task` ON `task_mentions` (`task_id`);