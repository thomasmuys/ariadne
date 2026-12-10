ALTER TABLE `mail_accounts` ADD `smtp_host` text;--> statement-breakpoint
ALTER TABLE `mail_accounts` ADD `smtp_port` integer;--> statement-breakpoint
ALTER TABLE `mail_messages` ADD `triage` text;--> statement-breakpoint
ALTER TABLE `mail_messages` ADD `summary` text;--> statement-breakpoint
ALTER TABLE `mail_messages` ADD `draft` text;--> statement-breakpoint
ALTER TABLE `mail_messages` ADD `replied_at` text;