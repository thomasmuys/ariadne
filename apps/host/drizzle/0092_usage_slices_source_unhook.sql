-- Custom SQL migration file, put your code below! --
-- Written by hand, before 0093 rebuilds usage_slices and
-- usage_session_slices with the source in their keys: the trigger that
-- fills them goes until 0094 makes it again, and the column 0093 copies
-- is added here so its copy finds it. 0094 sums every entry again.
DROP TRIGGER IF EXISTS `usage_slices_add`;
--> statement-breakpoint
ALTER TABLE `usage_slices` ADD `source` text DEFAULT 'ariadne' NOT NULL;
--> statement-breakpoint
ALTER TABLE `usage_session_slices` ADD `source` text DEFAULT 'ariadne' NOT NULL;
