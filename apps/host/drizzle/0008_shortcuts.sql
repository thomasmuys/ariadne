CREATE TABLE `favourites` (
	`kind` text NOT NULL,
	`item_id` text NOT NULL,
	`position` integer NOT NULL,
	PRIMARY KEY(`kind`, `item_id`)
);
--> statement-breakpoint
CREATE TABLE `recent_items` (
	`kind` text NOT NULL,
	`item_id` text NOT NULL,
	`sequence` integer NOT NULL,
	PRIMARY KEY(`kind`, `item_id`)
);
