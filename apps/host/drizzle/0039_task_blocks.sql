CREATE TABLE `task_blocks` (
	`blocked_id` text NOT NULL,
	`blocker_id` text NOT NULL,
	PRIMARY KEY(`blocked_id`, `blocker_id`),
	FOREIGN KEY (`blocked_id`) REFERENCES `tasks`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`blocker_id`) REFERENCES `tasks`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `task_blocks_blocker` ON `task_blocks` (`blocker_id`);