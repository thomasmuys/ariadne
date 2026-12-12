CREATE TABLE `agent_notes` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL,
	`run_id` text,
	`text` text NOT NULL,
	`created_at` text NOT NULL,
	`removed_at` text,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`run_id`) REFERENCES `agent_runs`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `agent_notes_project` ON `agent_notes` (`project_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `agent_notes_run` ON `agent_notes` (`run_id`);--> statement-breakpoint
ALTER TABLE `project_context` ADD `memory_seen_at` text;