CREATE TABLE `ai_connections` (
	`id` text PRIMARY KEY NOT NULL,
	`harness` text NOT NULL,
	`name` text NOT NULL,
	`folder` text,
	`created_at` text NOT NULL
);
--> statement-breakpoint
ALTER TABLE `agent_runs` ADD `connection` text;