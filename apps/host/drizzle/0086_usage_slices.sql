CREATE TABLE `usage_session_slices` (
	`start` text NOT NULL,
	`tool` text NOT NULL,
	`session` text NOT NULL,
	PRIMARY KEY(`start`, `tool`, `session`)
);
--> statement-breakpoint
CREATE TABLE `usage_slices` (
	`start` text NOT NULL,
	`tool` text NOT NULL,
	`model` text NOT NULL,
	`input` integer DEFAULT 0 NOT NULL,
	`cache_read` integer DEFAULT 0 NOT NULL,
	`cache_write` integer DEFAULT 0 NOT NULL,
	`output` integer DEFAULT 0 NOT NULL,
	`reasoning` integer DEFAULT 0 NOT NULL,
	`cost_usd` real,
	`with_cost` integer DEFAULT 0 NOT NULL,
	`turns` integer DEFAULT 0 NOT NULL,
	PRIMARY KEY(`start`, `tool`, `model`)
);
