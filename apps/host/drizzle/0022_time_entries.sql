CREATE TABLE `time_entries` (
	`id` text PRIMARY KEY NOT NULL,
	`task_id` text NOT NULL,
	`started_at` text NOT NULL,
	`ended_at` text,
	FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `time_entries_task` ON `time_entries` (`task_id`,`started_at`);--> statement-breakpoint
CREATE UNIQUE INDEX `time_entries_running` ON `time_entries` ((1)) WHERE "time_entries"."ended_at" is null;