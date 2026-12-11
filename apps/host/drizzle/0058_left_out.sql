-- What search leaves out of a linked folder: the user's folders and patterns
-- (.gitignore syntax), and generated folders switched back on.
ALTER TABLE `project_folders` ADD `left_out` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `project_folders` ADD `searched_generated` text DEFAULT '[]' NOT NULL;