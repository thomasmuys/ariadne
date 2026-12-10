CREATE TABLE `sprints` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`start_date` text NOT NULL,
	`end_date` text NOT NULL,
	`closed_at` text,
	`created_at` text NOT NULL
);
--> statement-breakpoint
ALTER TABLE `tasks` ADD `sprint_id` text REFERENCES sprints(id) ON DELETE set null;--> statement-breakpoint
CREATE INDEX `tasks_sprint` ON `tasks` (`sprint_id`);