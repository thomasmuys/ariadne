CREATE TABLE `usage_prices` (
	`source` text PRIMARY KEY NOT NULL,
	`fetched_at` text,
	`models` text,
	`checked_at` text,
	`error` text
);
