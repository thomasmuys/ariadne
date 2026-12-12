CREATE TABLE `mail_unsubscribes` (
	`key` text PRIMARY KEY NOT NULL,
	`unsubscribed_at` text NOT NULL,
	`account_id` integer NOT NULL,
	FOREIGN KEY (`account_id`) REFERENCES `mail_accounts`(`id`) ON UPDATE no action ON DELETE cascade
);
