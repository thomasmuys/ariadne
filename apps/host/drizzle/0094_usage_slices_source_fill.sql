-- Custom SQL migration file, put your code below! --
-- Written by hand: drizzle-kit does not track triggers. Each entry adds to
-- the quarter of an hour it falls in, by source, tool, model, project and
-- account, and to its session's sums there; an entry deleted takes out
-- what it added (see usage_slices in usage-schema.ts). Then every entry is
-- summed again, now by source too.
CREATE TRIGGER `usage_slices_add` AFTER INSERT ON `usage_entries` BEGIN
	INSERT INTO `usage_slices` (`start`, `source`, `tool`, `model`, `project`, `account`, `input`, `cache_read`, `cache_write`, `output`, `reasoning`, `cost_usd`, `with_cost`, `turns`)
	VALUES (substr(new.at,1,14) || printf('%02d', (cast(substr(new.at,15,2) as integer) / 15) * 15) || ':00.000Z', new.source, new.tool, coalesce(new.model, ''), coalesce(new.project_id, ''), coalesce(new.connection, ''), new.input, new.cache_read, new.cache_write, new.output, new.reasoning, new.cost_usd, new.cost_usd IS NOT NULL, 1)
	ON CONFLICT (`start`, `source`, `tool`, `model`, `project`, `account`) DO UPDATE SET
		`input` = `input` + excluded.`input`,
		`cache_read` = `cache_read` + excluded.`cache_read`,
		`cache_write` = `cache_write` + excluded.`cache_write`,
		`output` = `output` + excluded.`output`,
		`reasoning` = `reasoning` + excluded.`reasoning`,
		`cost_usd` = CASE WHEN excluded.`cost_usd` IS NULL THEN `cost_usd` ELSE coalesce(`cost_usd`, 0) + excluded.`cost_usd` END,
		`with_cost` = `with_cost` + excluded.`with_cost`,
		`turns` = `turns` + 1;
	INSERT INTO `usage_session_slices` (`start`, `source`, `tool`, `model`, `project`, `account`, `input`, `cache_read`, `cache_write`, `output`, `reasoning`, `cost_usd`, `with_cost`, `turns`, `session`)
	SELECT substr(new.at,1,14) || printf('%02d', (cast(substr(new.at,15,2) as integer) / 15) * 15) || ':00.000Z', new.source, new.tool, coalesce(new.model, ''), coalesce(new.project_id, ''), coalesce(new.connection, ''), new.input, new.cache_read, new.cache_write, new.output, new.reasoning, new.cost_usd, new.cost_usd IS NOT NULL, 1, coalesce('run:' || new.run_id, 'conversation:' || new.conversation_id, 'session:' || new.session_id)
	WHERE coalesce('run:' || new.run_id, 'conversation:' || new.conversation_id, 'session:' || new.session_id) IS NOT NULL
	ON CONFLICT (`start`, `source`, `tool`, `session`, `model`, `project`, `account`) DO UPDATE SET
		`input` = `input` + excluded.`input`,
		`cache_read` = `cache_read` + excluded.`cache_read`,
		`cache_write` = `cache_write` + excluded.`cache_write`,
		`output` = `output` + excluded.`output`,
		`reasoning` = `reasoning` + excluded.`reasoning`,
		`cost_usd` = CASE WHEN excluded.`cost_usd` IS NULL THEN `cost_usd` ELSE coalesce(`cost_usd`, 0) + excluded.`cost_usd` END,
		`with_cost` = `with_cost` + excluded.`with_cost`,
		`turns` = `turns` + 1;
END;
--> statement-breakpoint
CREATE TRIGGER `usage_slices_drop` AFTER DELETE ON `usage_entries` BEGIN
	UPDATE `usage_slices` SET
		`input` = `input` - old.`input`,
		`cache_read` = `cache_read` - old.`cache_read`,
		`cache_write` = `cache_write` - old.`cache_write`,
		`output` = `output` - old.`output`,
		`reasoning` = `reasoning` - old.`reasoning`,
		`cost_usd` = CASE WHEN old.`cost_usd` IS NULL THEN `cost_usd` ELSE `cost_usd` - old.`cost_usd` END,
		`with_cost` = `with_cost` - (old.`cost_usd` IS NOT NULL),
		`turns` = `turns` - 1
	WHERE `start` = substr(old.at,1,14) || printf('%02d', (cast(substr(old.at,15,2) as integer) / 15) * 15) || ':00.000Z' AND `source` = old.source AND `tool` = old.tool AND `model` = coalesce(old.model, '') AND `project` = coalesce(old.project_id, '') AND `account` = coalesce(old.connection, '');
	DELETE FROM `usage_slices` WHERE `start` = substr(old.at,1,14) || printf('%02d', (cast(substr(old.at,15,2) as integer) / 15) * 15) || ':00.000Z' AND `source` = old.source AND `tool` = old.tool AND `model` = coalesce(old.model, '') AND `project` = coalesce(old.project_id, '') AND `account` = coalesce(old.connection, '') AND `turns` <= 0;
	UPDATE `usage_session_slices` SET
		`input` = `input` - old.`input`,
		`cache_read` = `cache_read` - old.`cache_read`,
		`cache_write` = `cache_write` - old.`cache_write`,
		`output` = `output` - old.`output`,
		`reasoning` = `reasoning` - old.`reasoning`,
		`cost_usd` = CASE WHEN old.`cost_usd` IS NULL THEN `cost_usd` ELSE `cost_usd` - old.`cost_usd` END,
		`with_cost` = `with_cost` - (old.`cost_usd` IS NOT NULL),
		`turns` = `turns` - 1
	WHERE `start` = substr(old.at,1,14) || printf('%02d', (cast(substr(old.at,15,2) as integer) / 15) * 15) || ':00.000Z' AND `source` = old.source AND `tool` = old.tool AND `model` = coalesce(old.model, '') AND `project` = coalesce(old.project_id, '') AND `account` = coalesce(old.connection, '') AND `session` = coalesce('run:' || old.run_id, 'conversation:' || old.conversation_id, 'session:' || old.session_id);
	DELETE FROM `usage_session_slices` WHERE `start` = substr(old.at,1,14) || printf('%02d', (cast(substr(old.at,15,2) as integer) / 15) * 15) || ':00.000Z' AND `source` = old.source AND `tool` = old.tool AND `model` = coalesce(old.model, '') AND `project` = coalesce(old.project_id, '') AND `account` = coalesce(old.connection, '') AND `session` = coalesce('run:' || old.run_id, 'conversation:' || old.conversation_id, 'session:' || old.session_id) AND `turns` <= 0;
END;
--> statement-breakpoint
DELETE FROM `usage_slices`;
--> statement-breakpoint
DELETE FROM `usage_session_slices`;
--> statement-breakpoint
INSERT INTO `usage_slices` (`start`, `source`, `tool`, `model`, `project`, `account`, `input`, `cache_read`, `cache_write`, `output`, `reasoning`, `cost_usd`, `with_cost`, `turns`)
SELECT substr(usage_entries.at,1,14) || printf('%02d', (cast(substr(usage_entries.at,15,2) as integer) / 15) * 15) || ':00.000Z', `source`, `tool`, coalesce(`model`, ''), coalesce(`project_id`, ''), coalesce(`connection`, ''), sum(`input`), sum(`cache_read`), sum(`cache_write`), sum(`output`), sum(`reasoning`), sum(`cost_usd`), count(`cost_usd`), count(*)
FROM `usage_entries` GROUP BY 1, 2, 3, 4, 5, 6;
--> statement-breakpoint
INSERT INTO `usage_session_slices` (`start`, `source`, `tool`, `model`, `project`, `account`, `input`, `cache_read`, `cache_write`, `output`, `reasoning`, `cost_usd`, `with_cost`, `turns`, `session`)
SELECT substr(usage_entries.at,1,14) || printf('%02d', (cast(substr(usage_entries.at,15,2) as integer) / 15) * 15) || ':00.000Z', `source`, `tool`, coalesce(`model`, ''), coalesce(`project_id`, ''), coalesce(`connection`, ''), sum(`input`), sum(`cache_read`), sum(`cache_write`), sum(`output`), sum(`reasoning`), sum(`cost_usd`), count(`cost_usd`), count(*), coalesce('run:' || usage_entries.run_id, 'conversation:' || usage_entries.conversation_id, 'session:' || usage_entries.session_id)
FROM `usage_entries` WHERE coalesce('run:' || usage_entries.run_id, 'conversation:' || usage_entries.conversation_id, 'session:' || usage_entries.session_id) IS NOT NULL GROUP BY 1, 2, 3, 4, 5, 6, 15;
