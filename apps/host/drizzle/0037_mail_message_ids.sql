ALTER TABLE `mail_messages` ADD `message_id` text;--> statement-breakpoint
CREATE INDEX `mail_messages_message_id` ON `mail_messages` (`message_id`);