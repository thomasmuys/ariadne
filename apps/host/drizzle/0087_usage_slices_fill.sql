-- Custom SQL migration file, put your code below! --
-- Written by hand: drizzle-kit does not track triggers. Each entry adds to
-- the quarter of an hour it falls in (see usage_slices in usage-schema.ts).
CREATE TRIGGER `usage_slices_add` AFTER INSERT ON `usage_entries` BEGIN
	INSERT INTO `usage_slices` (`start`, `tool`, `model`, `input`, `cache_read`, `cache_write`, `output`, `reasoning`, `cost_usd`, `with_cost`, `turns`)
	VALUES (substr(new.at,1,14) || printf('%02d', (cast(substr(new.at,15,2) as integer) / 15) * 15) || ':00.000Z', new.tool, coalesce(new.model, ''), new.input, new.cache_read, new.cache_write, new.output, new.reasoning, new.cost_usd, new.cost_usd IS NOT NULL, 1)
	ON CONFLICT (`start`, `tool`, `model`) DO UPDATE SET
		`input` = `input` + excluded.`input`,
		`cache_read` = `cache_read` + excluded.`cache_read`,
		`cache_write` = `cache_write` + excluded.`cache_write`,
		`output` = `output` + excluded.`output`,
		`reasoning` = `reasoning` + excluded.`reasoning`,
		`cost_usd` = CASE WHEN excluded.`cost_usd` IS NULL THEN `cost_usd` ELSE coalesce(`cost_usd`, 0) + excluded.`cost_usd` END,
		`with_cost` = `with_cost` + excluded.`with_cost`,
		`turns` = `turns` + 1;
	INSERT OR IGNORE INTO `usage_session_slices` (`start`, `tool`, `session`)
	SELECT substr(new.at,1,14) || printf('%02d', (cast(substr(new.at,15,2) as integer) / 15) * 15) || ':00.000Z', new.tool, coalesce('run:' || new.run_id, 'conversation:' || new.conversation_id, 'session:' || new.session_id)
	WHERE coalesce('run:' || new.run_id, 'conversation:' || new.conversation_id, 'session:' || new.session_id) IS NOT NULL;
END;
--> statement-breakpoint
INSERT INTO `usage_slices` (`start`, `tool`, `model`, `input`, `cache_read`, `cache_write`, `output`, `reasoning`, `cost_usd`, `with_cost`, `turns`)
SELECT substr(at,1,14) || printf('%02d', (cast(substr(at,15,2) as integer) / 15) * 15) || ':00.000Z', `tool`, coalesce(`model`, ''), sum(`input`), sum(`cache_read`), sum(`cache_write`), sum(`output`), sum(`reasoning`), sum(`cost_usd`), count(`cost_usd`), count(*)
FROM `usage_entries` GROUP BY 1, 2, 3;
--> statement-breakpoint
INSERT OR IGNORE INTO `usage_session_slices` (`start`, `tool`, `session`)
SELECT DISTINCT substr(at,1,14) || printf('%02d', (cast(substr(at,15,2) as integer) / 15) * 15) || ':00.000Z', `tool`, coalesce('run:' || usage_entries.run_id, 'conversation:' || usage_entries.conversation_id, 'session:' || usage_entries.session_id)
FROM `usage_entries` WHERE coalesce('run:' || usage_entries.run_id, 'conversation:' || usage_entries.conversation_id, 'session:' || usage_entries.session_id) IS NOT NULL;
