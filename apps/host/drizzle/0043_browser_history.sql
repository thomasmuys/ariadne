CREATE TABLE `bookmarks` (
	`id` text PRIMARY KEY NOT NULL,
	`url` text NOT NULL,
	`title` text NOT NULL,
	`search_text` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `bookmarks_url` ON `bookmarks` (`url`);--> statement-breakpoint
CREATE TABLE `browser_visits` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`profile` text NOT NULL,
	`url` text NOT NULL,
	`title` text DEFAULT '' NOT NULL,
	`search_text` text NOT NULL,
	`visited_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `browser_visits_page` ON `browser_visits` (`profile`,`url`);--> statement-breakpoint
CREATE INDEX `browser_visits_time` ON `browser_visits` (`profile`,`visited_at`);--> statement-breakpoint
CREATE INDEX `browser_visits_age` ON `browser_visits` (`visited_at`);