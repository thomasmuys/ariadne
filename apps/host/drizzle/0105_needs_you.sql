CREATE TABLE `needs_you_history` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`key` text NOT NULL,
	`kind` text NOT NULL,
	`project_id` text,
	`run_id` text,
	`title` text NOT NULL,
	`outcome` text NOT NULL,
	`answer` text,
	`waiting_since` text NOT NULL,
	`left_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `needs_you_history_left` ON `needs_you_history` (`left_at`);--> statement-breakpoint
CREATE TABLE `needs_you_state` (
	`key` text PRIMARY KEY NOT NULL,
	`scope` text NOT NULL,
	`kind` text NOT NULL,
	`project_id` text,
	`run_id` text,
	`title` text NOT NULL,
	`waiting_since` text NOT NULL,
	`read_at` text,
	`snoozed_until` text,
	`done_at` text
);
--> statement-breakpoint
CREATE INDEX `needs_you_state_scope` ON `needs_you_state` (`scope`);