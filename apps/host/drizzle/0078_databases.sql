CREATE TABLE `databases` (
	`page_id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`turned_off_at` text,
	FOREIGN KEY (`page_id`) REFERENCES `pages`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `databases_turned_off` ON `databases` (`turned_off_at`);--> statement-breakpoint
CREATE TABLE `properties` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text,
	`database_id` text,
	`name` text NOT NULL,
	`type` text NOT NULL,
	`options` text NOT NULL,
	`position` integer NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`database_id`) REFERENCES `databases`(`page_id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "properties_one_owner" CHECK(("properties"."project_id" IS NULL) <> ("properties"."database_id" IS NULL))
);
--> statement-breakpoint
CREATE INDEX `properties_project` ON `properties` (`project_id`);--> statement-breakpoint
CREATE INDEX `properties_database` ON `properties` (`database_id`);--> statement-breakpoint
CREATE TABLE `task_property_values` (
	`task_id` text NOT NULL,
	`property_id` text NOT NULL,
	`value` text NOT NULL,
	PRIMARY KEY(`task_id`, `property_id`),
	FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`property_id`) REFERENCES `properties`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `task_property_values_property` ON `task_property_values` (`property_id`);--> statement-breakpoint
CREATE TABLE `views` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text,
	`database_id` text,
	`name` text NOT NULL,
	`settings` text NOT NULL,
	`position` integer NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`database_id`) REFERENCES `databases`(`page_id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "views_at_most_one_owner" CHECK("views"."project_id" IS NULL OR "views"."database_id" IS NULL)
);
--> statement-breakpoint
CREATE INDEX `views_project` ON `views` (`project_id`);--> statement-breakpoint
CREATE INDEX `views_database` ON `views` (`database_id`);--> statement-breakpoint
-- Custom fields become their project's task properties, with the same ids
-- (a choice field is a select); their values and saved views move along.
INSERT INTO `properties` (`id`, `project_id`, `database_id`, `name`, `type`, `options`, `position`, `created_at`)
  SELECT `id`, `project_id`, NULL, `name`,
    CASE `type` WHEN 'choice' THEN 'select' ELSE `type` END,
    CASE `type` WHEN 'choice' THEN json_object('choices', json(`choices`)) ELSE '{}' END,
    `position`, `created_at`
  FROM `custom_fields`;--> statement-breakpoint
INSERT INTO `task_property_values` (`task_id`, `property_id`, `value`)
  SELECT `task_id`, `field_id`, `value` FROM `task_field_values`;--> statement-breakpoint
INSERT INTO `views` (`id`, `project_id`, `database_id`, `name`, `settings`, `position`, `created_at`)
  SELECT `id`, `project_id`, NULL, `name`, `settings`, `position`, `created_at` FROM `saved_views`;
