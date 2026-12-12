CREATE TABLE `project_repositories` (
	`project_id` text NOT NULL,
	`root` text NOT NULL,
	`follow` integer NOT NULL,
	PRIMARY KEY(`project_id`, `root`),
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
ALTER TABLE `project_context` ADD `repository_file_only` integer DEFAULT false NOT NULL;