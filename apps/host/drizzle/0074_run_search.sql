-- Word index of agent runs: one row for each prompt, reply, message of the
-- agent and end-of-turn summary, under the event's own id (its rowid), so
-- adding a message never rewrites the run's other text and a removed event
-- finds its row at once. A run matches when every word is in one of its
-- rows (`RunSearch`). Drizzle has no FTS5 support, so this migration is
-- hand-written; triggers keep the index in step with `agent_run_events`.
CREATE VIRTUAL TABLE `run_search` USING fts5(
	`run_id` UNINDEXED,
	`text`,
	tokenize = 'unicode61 remove_diacritics 2',
	prefix = '2 3'
);
--> statement-breakpoint
CREATE TRIGGER `agent_run_events_search_insert` AFTER INSERT ON `agent_run_events`
WHEN new.`kind` IN ('user', 'text', 'result') BEGIN
	INSERT INTO `run_search` (`rowid`, `run_id`, `text`)
	VALUES (new.`id`, new.`run_id`, coalesce(json_extract(new.`data`, '$.text'), ''));
END;
--> statement-breakpoint
CREATE TRIGGER `agent_run_events_search_delete` AFTER DELETE ON `agent_run_events`
WHEN old.`kind` IN ('user', 'text', 'result') BEGIN
	DELETE FROM `run_search` WHERE `rowid` = old.`id`;
END;
--> statement-breakpoint
INSERT INTO `run_search` (`rowid`, `run_id`, `text`)
SELECT `id`, `run_id`, coalesce(json_extract(`data`, '$.text'), '')
FROM `agent_run_events` WHERE `kind` IN ('user', 'text', 'result');
