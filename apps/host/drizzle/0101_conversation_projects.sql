ALTER TABLE `conversations` ADD `project_id` text REFERENCES projects(id) ON DELETE set null;--> statement-breakpoint
CREATE INDEX `conversations_project` ON `conversations` (`project_id`);