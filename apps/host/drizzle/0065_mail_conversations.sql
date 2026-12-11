DROP INDEX `mail_messages_uid_unique`;--> statement-breakpoint
ALTER TABLE `mail_messages` ADD `folder` text DEFAULT 'inbox' NOT NULL;--> statement-breakpoint
ALTER TABLE `mail_messages` ADD `in_reply_to` text;--> statement-breakpoint
ALTER TABLE `mail_messages` ADD `refs` text;--> statement-breakpoint
ALTER TABLE `mail_messages` ADD `thread_id` text;--> statement-breakpoint
ALTER TABLE `mail_messages` ADD `recipients` text DEFAULT '' NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX `mail_messages_folder_uid` ON `mail_messages` (`folder`,`uid`);--> statement-breakpoint
ALTER TABLE `mail_accounts` ADD `sent_folder` text;--> statement-breakpoint
ALTER TABLE `mail_accounts` ADD `sent_uid_validity` text;