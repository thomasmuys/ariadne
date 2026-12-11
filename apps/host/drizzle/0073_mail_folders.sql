CREATE TABLE `mail_folders` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`path` text NOT NULL,
	`name` text NOT NULL,
	`role` text,
	`depth` integer NOT NULL,
	`selectable` integer NOT NULL,
	`position` integer NOT NULL,
	`total` integer DEFAULT 0 NOT NULL,
	`unseen` integer DEFAULT 0 NOT NULL,
	`uid_validity` text,
	`keep` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `mail_folders_path` ON `mail_folders` (`path`);