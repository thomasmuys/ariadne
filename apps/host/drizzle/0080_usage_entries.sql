CREATE TABLE `usage_entries` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`at` text NOT NULL,
	`tool` text NOT NULL,
	`model` text,
	`source` text DEFAULT 'ariadne' NOT NULL,
	`identity_id` text,
	`connection` text,
	`project_id` text,
	`run_id` text,
	`conversation_id` text,
	`session_id` text,
	`request_id` text,
	`input` integer DEFAULT 0 NOT NULL,
	`cache_read` integer DEFAULT 0 NOT NULL,
	`cache_write` integer DEFAULT 0 NOT NULL,
	`output` integer DEFAULT 0 NOT NULL,
	`reasoning` integer DEFAULT 0 NOT NULL,
	`reported` integer DEFAULT true NOT NULL,
	`cost_usd` real,
	FOREIGN KEY (`identity_id`) REFERENCES `identities`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`run_id`) REFERENCES `agent_runs`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`conversation_id`) REFERENCES `conversations`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `usage_entries_at` ON `usage_entries` (`at`);--> statement-breakpoint
CREATE INDEX `usage_entries_run` ON `usage_entries` (`run_id`);--> statement-breakpoint
CREATE INDEX `usage_entries_conversation` ON `usage_entries` (`conversation_id`);--> statement-breakpoint
CREATE INDEX `usage_entries_session` ON `usage_entries` (`tool`,`session_id`,`model`);