ALTER TABLE `calendar_events` ADD `description` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `calendar_events` ADD `organizer` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `calendar_events` ADD `call_url` text;