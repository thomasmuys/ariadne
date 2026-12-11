CREATE TABLE `task_comments` (
	`id` text PRIMARY KEY NOT NULL,
	`task_id` text NOT NULL,
	`entry_id` integer NOT NULL,
	`state` blob,
	`edited_at` text,
	`deleted_at` text,
	FOREIGN KEY (`entry_id`) REFERENCES `task_activity`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `task_comments_entry` ON `task_comments` (`entry_id`);--> statement-breakpoint
CREATE INDEX `task_comments_task` ON `task_comments` (`task_id`);--> statement-breakpoint
-- Hand-written: a task's comments join its description in `task_search`'s
-- body, read by the host like a changed description.
CREATE TRIGGER `task_comments_search_insert` AFTER INSERT ON `task_comments` BEGIN
	INSERT OR REPLACE INTO `task_search_stale` (`task_id`) VALUES (new.`task_id`);
END;
--> statement-breakpoint
CREATE TRIGGER `task_comments_search_update` AFTER UPDATE OF `state` ON `task_comments` BEGIN
	INSERT OR REPLACE INTO `task_search_stale` (`task_id`) VALUES (new.`task_id`);
END;
