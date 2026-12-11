-- Custom SQL migration file, put your code below! --
-- Written by hand, before 0089 rebuilds usage_slices and
-- usage_session_slices with project and account in their keys: the
-- trigger that fills them goes until 0090 makes it again, and the columns
-- 0089 copies are added here so its copy finds them. 0090 sums every
-- entry again, so what is copied does not matter.
DROP TRIGGER IF EXISTS `usage_slices_add`;
--> statement-breakpoint
ALTER TABLE `usage_slices` ADD `project` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `usage_slices` ADD `account` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `usage_session_slices` ADD `model` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `usage_session_slices` ADD `project` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `usage_session_slices` ADD `account` text DEFAULT '' NOT NULL;
--> statement-breakpoint
ALTER TABLE `usage_session_slices` ADD `input` integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE `usage_session_slices` ADD `cache_read` integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE `usage_session_slices` ADD `cache_write` integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE `usage_session_slices` ADD `output` integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE `usage_session_slices` ADD `reasoning` integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE `usage_session_slices` ADD `cost_usd` real;
--> statement-breakpoint
ALTER TABLE `usage_session_slices` ADD `with_cost` integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE `usage_session_slices` ADD `turns` integer DEFAULT 0 NOT NULL;
