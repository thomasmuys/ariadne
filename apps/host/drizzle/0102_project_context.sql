CREATE TABLE `project_context` (
	`project_id` text PRIMARY KEY NOT NULL,
	`instructions_page_id` text,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`instructions_page_id`) REFERENCES `pages`(`id`) ON UPDATE no action ON DELETE set null
);
