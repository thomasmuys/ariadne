-- Custom SQL migration file, put your code below! --
-- Written by hand (#1024): Gemini CLI, Copilot CLI and Antigravity CLI
-- count cached input inside ACP's `inputTokens`, which runs and answers
-- here stored as uncached input too. Take it out of the entries they left,
-- as `acpUsage` now does, then sum their slices again: the slice triggers
-- follow inserts and deletes only.
UPDATE `usage_entries` SET `input` = max(0, `input` - `cache_read` - `cache_write`)
WHERE `source` = 'ariadne' AND `tool` IN ('gemini', 'antigravity', 'copilot') AND `reported` = 1;
--> statement-breakpoint
DELETE FROM `usage_slices` WHERE `source` = 'ariadne' AND `tool` IN ('gemini', 'antigravity', 'copilot');
--> statement-breakpoint
DELETE FROM `usage_session_slices` WHERE `source` = 'ariadne' AND `tool` IN ('gemini', 'antigravity', 'copilot');
--> statement-breakpoint
INSERT INTO `usage_slices` (`start`, `source`, `tool`, `model`, `project`, `account`, `input`, `cache_read`, `cache_write`, `output`, `reasoning`, `cost_usd`, `with_cost`, `turns`)
SELECT substr(usage_entries.at,1,14) || printf('%02d', (cast(substr(usage_entries.at,15,2) as integer) / 15) * 15) || ':00.000Z', `source`, `tool`, coalesce(`model`, ''), coalesce(`project_id`, ''), coalesce(`connection`, ''), sum(`input`), sum(`cache_read`), sum(`cache_write`), sum(`output`), sum(`reasoning`), sum(`cost_usd`), count(`cost_usd`), count(*)
FROM `usage_entries` WHERE `source` = 'ariadne' AND `tool` IN ('gemini', 'antigravity', 'copilot') GROUP BY 1, 2, 3, 4, 5, 6;
--> statement-breakpoint
INSERT INTO `usage_session_slices` (`start`, `source`, `tool`, `model`, `project`, `account`, `input`, `cache_read`, `cache_write`, `output`, `reasoning`, `cost_usd`, `with_cost`, `turns`, `session`)
SELECT substr(usage_entries.at,1,14) || printf('%02d', (cast(substr(usage_entries.at,15,2) as integer) / 15) * 15) || ':00.000Z', `source`, `tool`, coalesce(`model`, ''), coalesce(`project_id`, ''), coalesce(`connection`, ''), sum(`input`), sum(`cache_read`), sum(`cache_write`), sum(`output`), sum(`reasoning`), sum(`cost_usd`), count(`cost_usd`), count(*), coalesce('run:' || usage_entries.run_id, 'conversation:' || usage_entries.conversation_id, 'session:' || usage_entries.session_id)
FROM `usage_entries` WHERE `source` = 'ariadne' AND `tool` IN ('gemini', 'antigravity', 'copilot') AND coalesce('run:' || usage_entries.run_id, 'conversation:' || usage_entries.conversation_id, 'session:' || usage_entries.session_id) IS NOT NULL GROUP BY 1, 2, 3, 4, 5, 6, 15;
