CREATE TABLE `task_trash` (
	`id` text PRIMARY KEY NOT NULL,
	`number` integer NOT NULL,
	`title` text NOT NULL,
	`project_id` text,
	`trashed_at` text NOT NULL,
	`subtasks` integer NOT NULL,
	`task_ids` text NOT NULL,
	`snapshot` text NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `task_trash_trashed_at` ON `task_trash` (`trashed_at`);