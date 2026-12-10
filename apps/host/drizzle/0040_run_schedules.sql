CREATE TABLE `run_schedules` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`folder` text,
	`prompt` text NOT NULL,
	`harness` text NOT NULL,
	`model` text,
	`permission_mode` text NOT NULL,
	`queue` integer NOT NULL,
	`repeat` text NOT NULL,
	`weekday` integer,
	`time` text NOT NULL,
	`paused` integer DEFAULT false NOT NULL,
	`next_run_at` text,
	`last_run_id` text,
	`last_run_at` text,
	`problem` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`last_run_id`) REFERENCES `agent_runs`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `run_schedules_next` ON `run_schedules` (`next_run_at`);