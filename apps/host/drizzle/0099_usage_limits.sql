CREATE TABLE `usage_limit_hit_runs` (
	`hit_id` integer NOT NULL,
	`run_id` text NOT NULL,
	PRIMARY KEY(`hit_id`, `run_id`),
	FOREIGN KEY (`hit_id`) REFERENCES `usage_limit_hits`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`run_id`) REFERENCES `agent_runs`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `usage_limit_hit_runs_run` ON `usage_limit_hit_runs` (`run_id`);--> statement-breakpoint
CREATE TABLE `usage_limit_hits` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`tool` text NOT NULL,
	`account` text NOT NULL,
	`window` text NOT NULL,
	`reached_at` text NOT NULL,
	`resets_at` text
);
--> statement-breakpoint
CREATE INDEX `usage_limit_hits_reached` ON `usage_limit_hits` (`reached_at`);--> statement-breakpoint
CREATE INDEX `usage_limit_hits_window` ON `usage_limit_hits` (`tool`,`account`,`window`);--> statement-breakpoint
CREATE TABLE `usage_limits` (
	`tool` text NOT NULL,
	`account` text NOT NULL,
	`window` text NOT NULL,
	`minutes` integer,
	`label` text,
	`used_percent` real,
	`resets_at` text,
	`status` text DEFAULT 'allowed' NOT NULL,
	`plan` text,
	`as_of` text NOT NULL,
	PRIMARY KEY(`tool`, `account`, `window`)
);
