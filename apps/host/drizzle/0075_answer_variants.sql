ALTER TABLE `conversation_messages` ADD `ai` text;--> statement-breakpoint
ALTER TABLE `conversation_messages` ADD `hidden` integer DEFAULT false NOT NULL;