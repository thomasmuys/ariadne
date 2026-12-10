ALTER TABLE `tasks` ADD `remind_at` text;--> statement-breakpoint
CREATE INDEX `tasks_remind_at` ON `tasks` (`remind_at`);