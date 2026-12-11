CREATE TABLE `calendar_alerts` (
	`calendar_id` text NOT NULL,
	`event_id` text NOT NULL,
	`start` text NOT NULL,
	PRIMARY KEY(`calendar_id`, `event_id`, `start`),
	FOREIGN KEY (`calendar_id`) REFERENCES `calendars`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
ALTER TABLE `calendar_events` ADD `declined_by` text DEFAULT '[]' NOT NULL;