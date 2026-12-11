CREATE TABLE `usage_import_files` (
	`path` text PRIMARY KEY NOT NULL,
	`offset` integer DEFAULT 0 NOT NULL,
	`size` integer DEFAULT 0 NOT NULL,
	`mtime_ms` real DEFAULT 0 NOT NULL,
	`state` text,
	`skipped` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_usage_session_slices` (
	`start` text NOT NULL,
	`source` text DEFAULT 'ariadne' NOT NULL,
	`tool` text NOT NULL,
	`model` text NOT NULL,
	`project` text DEFAULT '' NOT NULL,
	`account` text DEFAULT '' NOT NULL,
	`input` integer DEFAULT 0 NOT NULL,
	`cache_read` integer DEFAULT 0 NOT NULL,
	`cache_write` integer DEFAULT 0 NOT NULL,
	`output` integer DEFAULT 0 NOT NULL,
	`reasoning` integer DEFAULT 0 NOT NULL,
	`cost_usd` real,
	`with_cost` integer DEFAULT 0 NOT NULL,
	`turns` integer DEFAULT 0 NOT NULL,
	`session` text NOT NULL,
	PRIMARY KEY(`start`, `source`, `tool`, `session`, `model`, `project`, `account`)
);
--> statement-breakpoint
INSERT INTO `__new_usage_session_slices`("start", "source", "tool", "model", "project", "account", "input", "cache_read", "cache_write", "output", "reasoning", "cost_usd", "with_cost", "turns", "session") SELECT "start", "source", "tool", "model", "project", "account", "input", "cache_read", "cache_write", "output", "reasoning", "cost_usd", "with_cost", "turns", "session" FROM `usage_session_slices`;--> statement-breakpoint
DROP TABLE `usage_session_slices`;--> statement-breakpoint
ALTER TABLE `__new_usage_session_slices` RENAME TO `usage_session_slices`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE TABLE `__new_usage_slices` (
	`start` text NOT NULL,
	`source` text DEFAULT 'ariadne' NOT NULL,
	`tool` text NOT NULL,
	`model` text NOT NULL,
	`project` text DEFAULT '' NOT NULL,
	`account` text DEFAULT '' NOT NULL,
	`input` integer DEFAULT 0 NOT NULL,
	`cache_read` integer DEFAULT 0 NOT NULL,
	`cache_write` integer DEFAULT 0 NOT NULL,
	`output` integer DEFAULT 0 NOT NULL,
	`reasoning` integer DEFAULT 0 NOT NULL,
	`cost_usd` real,
	`with_cost` integer DEFAULT 0 NOT NULL,
	`turns` integer DEFAULT 0 NOT NULL,
	PRIMARY KEY(`start`, `source`, `tool`, `model`, `project`, `account`)
);
--> statement-breakpoint
INSERT INTO `__new_usage_slices`("start", "source", "tool", "model", "project", "account", "input", "cache_read", "cache_write", "output", "reasoning", "cost_usd", "with_cost", "turns") SELECT "start", "source", "tool", "model", "project", "account", "input", "cache_read", "cache_write", "output", "reasoning", "cost_usd", "with_cost", "turns" FROM `usage_slices`;--> statement-breakpoint
DROP TABLE `usage_slices`;--> statement-breakpoint
ALTER TABLE `__new_usage_slices` RENAME TO `usage_slices`;--> statement-breakpoint
CREATE INDEX `agent_runs_session` ON `agent_runs` (`session_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `usage_entries_outside` ON `usage_entries` (`tool`,`request_id`) WHERE "usage_entries"."source" = 'outside';