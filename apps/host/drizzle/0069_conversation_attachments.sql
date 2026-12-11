CREATE TABLE `conversation_attachments` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`message_id` integer NOT NULL,
	`kind` text NOT NULL,
	`ref_id` text NOT NULL,
	`name` text NOT NULL,
	`type` text,
	`size` integer,
	`left_out` integer DEFAULT false NOT NULL,
	`text` text,
	FOREIGN KEY (`message_id`) REFERENCES `conversation_messages`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `conversation_attachments_message` ON `conversation_attachments` (`message_id`,`id`);