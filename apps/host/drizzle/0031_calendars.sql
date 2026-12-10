CREATE TABLE `calendar_events` (
	`calendar_id` text NOT NULL,
	`id` text NOT NULL,
	`title` text NOT NULL,
	`location` text NOT NULL,
	`all_day` integer NOT NULL,
	`start` text NOT NULL,
	`end` text NOT NULL,
	PRIMARY KEY(`calendar_id`, `id`),
	FOREIGN KEY (`calendar_id`) REFERENCES `calendars`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `calendar_events_start` ON `calendar_events` (`start`);--> statement-breakpoint
CREATE TABLE `calendars` (
	`id` text PRIMARY KEY NOT NULL,
	`url` text NOT NULL,
	`name` text,
	`feed_name` text,
	`color` text NOT NULL,
	`shown` integer DEFAULT true NOT NULL,
	`created_at` text NOT NULL,
	`synced_at` text,
	`problem` text
);
