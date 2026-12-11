CREATE TABLE `mail_scheduled` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`answers` integer,
	`answers_header` text DEFAULT '' NOT NULL,
	`to` text NOT NULL,
	`cc` text NOT NULL,
	`bcc` text NOT NULL,
	`subject` text NOT NULL,
	`text` text NOT NULL,
	`send_at` text NOT NULL,
	`state` text DEFAULT 'waiting' NOT NULL,
	`error` text,
	`next_try` text,
	`tries` integer DEFAULT 0 NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `mail_scheduled_next_try` ON `mail_scheduled` (`next_try`);--> statement-breakpoint
ALTER TABLE `mail_messages` ADD `snoozed_until` text;--> statement-breakpoint
ALTER TABLE `mail_messages` ADD `woke_at` text;--> statement-breakpoint
CREATE INDEX `mail_messages_snoozed_until` ON `mail_messages` (`snoozed_until`);