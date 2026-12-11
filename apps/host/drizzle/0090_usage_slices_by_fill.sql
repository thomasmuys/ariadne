-- Custom SQL migration file, put your code below! --
-- Written by hand: drizzle-kit does not track triggers. Each entry adds to
-- the quarter of an hour it falls in, by tool, model, project and account,
-- and to its session's sums there (see usage_slices in usage-schema.ts).
-- Then every entry is summed again, now by project and account too.
CREATE TRIGGER `usage_slices_add` AFTER INSERT ON `usage_entries` BEGIN
	INSERT INTO `usage_slices` (`start`, `tool`, `model`, `project`, `account`, `input`, `cache_read`, `cache_write`, `output`, `reasoning`, `cost_usd`, `with_cost`, `turns`)
	VALUES (substr(new.at,1,14) || printf('%02d', (cast(substr(new.at,15,2) as integer) / 15) * 15) || ':00.000Z', new.tool, coalesce(new.model, ''), coalesce(new.project_id, ''), coalesce(new.connection, ''), new.input, new.cache_read, new.cache_write, new.output, new.reasoning, new.cost_usd, new.cost_usd IS NOT NULL, 1)
	ON CONFLICT (`start`, `tool`, `model`, `project`, `account`) DO UPDATE SET
		`input` = `input` + excluded.`input`,
		`cache_read` = `cache_read` + excluded.`cache_read`,
		`cache_write` = `cache_write` + excluded.`cache_write`,
		`output` = `output` + excluded.`output`,
		`reasoning` = `reasoning` + excluded.`reasoning`,
		`cost_usd` = CASE WHEN excluded.`cost_usd` IS NULL THEN `cost_usd` ELSE coalesce(`cost_usd`, 0) + excluded.`cost_usd` END,
		`with_cost` = `with_cost` + excluded.`with_cost`,
		`turns` = `turns` + 1;
	INSERT INTO `usage_session_slices` (`start`, `tool`, `model`, `project`, `account`, `input`, `cache_read`, `cache_write`, `output`, `reasoning`, `cost_usd`, `with_cost`, `turns`, `session`)
	SELECT substr(new.at,1,14) || printf('%02d', (cast(substr(new.at,15,2) as integer) / 15) * 15) || ':00.000Z', new.tool, coalesce(new.model, ''), coalesce(new.project_id, ''), coalesce(new.connection, ''), new.input, new.cache_read, new.cache_write, new.output, new.reasoning, new.cost_usd, new.cost_usd IS NOT NULL, 1, coalesce('run:' || new.run_id, 'conversation:' || new.conversation_id, 'session:' || new.session_id)
	WHERE coalesce('run:' || new.run_id, 'conversation:' || new.conversation_id, 'session:' || new.session_id) IS NOT NULL
	ON CONFLICT (`start`, `tool`, `session`, `model`, `project`, `account`) DO UPDATE SET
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
DELETE FROM `usage_slices`;
--> statement-breakpoint
DELETE FROM `usage_session_slices`;
--> statement-breakpoint
INSERT INTO `usage_slices` (`start`, `tool`, `model`, `project`, `account`, `input`, `cache_read`, `cache_write`, `output`, `reasoning`, `cost_usd`, `with_cost`, `turns`)
SELECT substr(at,1,14) || printf('%02d', (cast(substr(at,15,2) as integer) / 15) * 15) || ':00.000Z', `tool`, coalesce(`model`, ''), coalesce(`project_id`, ''), coalesce(`connection`, ''), sum(`input`), sum(`cache_read`), sum(`cache_write`), sum(`output`), sum(`reasoning`), sum(`cost_usd`), count(`cost_usd`), count(*)
FROM `usage_entries` GROUP BY 1, 2, 3, 4, 5;
--> statement-breakpoint
INSERT INTO `usage_session_slices` (`start`, `tool`, `model`, `project`, `account`, `input`, `cache_read`, `cache_write`, `output`, `reasoning`, `cost_usd`, `with_cost`, `turns`, `session`)
SELECT substr(at,1,14) || printf('%02d', (cast(substr(at,15,2) as integer) / 15) * 15) || ':00.000Z', `tool`, coalesce(`model`, ''), coalesce(`project_id`, ''), coalesce(`connection`, ''), sum(`input`), sum(`cache_read`), sum(`cache_write`), sum(`output`), sum(`reasoning`), sum(`cost_usd`), count(`cost_usd`), count(*), coalesce('run:' || run_id, 'conversation:' || conversation_id, 'session:' || session_id)
FROM `usage_entries` WHERE coalesce('run:' || run_id, 'conversation:' || conversation_id, 'session:' || session_id) IS NOT NULL GROUP BY 1, 2, 3, 4, 5, 14;
