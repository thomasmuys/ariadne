CREATE TABLE `identities` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`claude` text NOT NULL,
	`codex` text NOT NULL,
	`gemini` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
ALTER TABLE `agent_runs` ADD `identity_id` text;--> statement-breakpoint
ALTER TABLE `agent_runs` ADD `identity_name` text;--> statement-breakpoint
ALTER TABLE `projects` ADD `identity_id` text;