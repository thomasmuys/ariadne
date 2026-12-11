CREATE TABLE `mail_drafts` (
	`id` text PRIMARY KEY NOT NULL,
	`to` text NOT NULL,
	`cc` text NOT NULL,
	`bcc` text NOT NULL,
	`subject` text NOT NULL,
	`text` text NOT NULL,
	`written_by` text,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `mail_drafts_updated` ON `mail_drafts` (`updated_at`);