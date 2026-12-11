CREATE TABLE `task_activity` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`task_id` text NOT NULL,
	`at` text NOT NULL,
	`actor` text NOT NULL,
	`kind` text NOT NULL,
	`changes` text NOT NULL,
	`repeat_of` text
);
--> statement-breakpoint
CREATE INDEX `task_activity_task` ON `task_activity` (`task_id`,`id`);