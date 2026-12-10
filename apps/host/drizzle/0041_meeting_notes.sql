CREATE TABLE `calendar_event_notes` (
	`calendar_id` text NOT NULL,
	`event_id` text NOT NULL,
	`page_id` text NOT NULL,
	PRIMARY KEY(`calendar_id`, `event_id`),
	FOREIGN KEY (`calendar_id`) REFERENCES `calendars`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`page_id`) REFERENCES `pages`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
ALTER TABLE `calendar_events` ADD `attendees` text DEFAULT '[]' NOT NULL;