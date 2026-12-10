CREATE TABLE `reply_changes` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`message_id` integer NOT NULL,
	`kind` text NOT NULL,
	`ref` text NOT NULL,
	`summary` text NOT NULL,
	`undo` text DEFAULT '{}' NOT NULL,
	`undone_at` text,
	FOREIGN KEY (`message_id`) REFERENCES `conversation_messages`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `reply_changes_message` ON `reply_changes` (`message_id`,`id`);--> statement-breakpoint
-- Pages and tasks replies created before now become changes they can undo.
INSERT INTO `reply_changes` (`message_id`, `kind`, `ref`, `summary`)
SELECT `m`.`id`,
	CASE json_extract(`c`.`value`, '$.kind') WHEN 'task' THEN 'task-created' ELSE 'page-created' END,
	`c`.`value`,
	'Created'
FROM `conversation_messages` `m`, json_each(`m`.`created`) `c`
WHERE json_valid(`m`.`created`)
ORDER BY `m`.`id`, `c`.`key`;--> statement-breakpoint
ALTER TABLE `conversation_messages` DROP COLUMN `created`;