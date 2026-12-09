ALTER TABLE `tasks` ADD `kind` text DEFAULT 'task' NOT NULL;--> statement-breakpoint
ALTER TABLE `tasks` ADD `parent_id` text REFERENCES tasks(id) ON DELETE set null;--> statement-breakpoint
CREATE INDEX `tasks_parent` ON `tasks` (`parent_id`);