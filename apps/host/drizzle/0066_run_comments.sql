CREATE TABLE `agent_run_comments` (
	`id` text PRIMARY KEY NOT NULL,
	`run_id` text NOT NULL,
	`path` text NOT NULL,
	`from_side` text NOT NULL,
	`from_line` integer NOT NULL,
	`to_side` text NOT NULL,
	`to_line` integer NOT NULL,
	`diff_index` integer NOT NULL,
	`quote` text NOT NULL,
	`text` text NOT NULL,
	`created_at` text NOT NULL,
	`sent_at` text,
	FOREIGN KEY (`run_id`) REFERENCES `agent_runs`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `agent_run_comments_run` ON `agent_run_comments` (`run_id`);