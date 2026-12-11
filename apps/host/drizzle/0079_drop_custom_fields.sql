-- Their rows moved to properties, task_property_values and views in 0078.
-- Values first: dropping a parent first would delete its children by cascade.
DROP TABLE `task_field_values`;--> statement-breakpoint
DROP TABLE `custom_fields`;--> statement-breakpoint
DROP TABLE `saved_views`;
