ALTER TABLE `projects` ADD `color` text;--> statement-breakpoint
ALTER TABLE `projects` ADD `pinned` integer DEFAULT false NOT NULL;