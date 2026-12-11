CREATE TABLE `browser_hidden_sites` (
	`origin` text PRIMARY KEY NOT NULL,
	`hidden_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `browser_site_icons` (
	`origin` text PRIMARY KEY NOT NULL,
	`type` text NOT NULL,
	`data` blob NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `browser_site_icons_age` ON `browser_site_icons` (`updated_at`);