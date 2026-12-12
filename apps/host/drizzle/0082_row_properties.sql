CREATE TABLE `page_authors` (
	`page_id` text PRIMARY KEY NOT NULL,
	`created_by` text NOT NULL,
	`edited_by` text NOT NULL,
	FOREIGN KEY (`page_id`) REFERENCES `pages`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `page_property_values` (
	`page_id` text NOT NULL,
	`property_id` text NOT NULL,
	`value` text NOT NULL,
	PRIMARY KEY(`page_id`, `property_id`),
	FOREIGN KEY (`page_id`) REFERENCES `pages`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`property_id`) REFERENCES `properties`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `page_property_values_property` ON `page_property_values` (`property_id`);