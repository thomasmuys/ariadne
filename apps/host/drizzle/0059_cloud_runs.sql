ALTER TABLE `agent_runs` ADD `where` text DEFAULT 'computer' NOT NULL;--> statement-breakpoint
ALTER TABLE `agent_runs` ADD `cloud_url` text;--> statement-breakpoint
ALTER TABLE `projects` ADD `cloud_runs` integer DEFAULT false NOT NULL;