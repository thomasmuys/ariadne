-- Ariadne uses AI subscriptions only, never API keys (DECISIONS.md, 2026-12-10).
-- Note that keys were removed, so Settings can say so once, then drop them.
INSERT OR REPLACE INTO `workspace_meta` (`key`, `value`) SELECT 'ai.removedKeys', 'true' WHERE EXISTS (SELECT 1 FROM `provider_keys`);--> statement-breakpoint
DROP TABLE `provider_keys`;--> statement-breakpoint
-- A project that started with an Anthropic model keeps it, now through the Claude subscription.
UPDATE `projects` SET `ai_provider` = 'claude' WHERE `ai_provider` = 'anthropic';--> statement-breakpoint
UPDATE `projects` SET `ai_provider` = NULL, `ai_model` = NULL WHERE `ai_provider` IN ('openai', 'google');
