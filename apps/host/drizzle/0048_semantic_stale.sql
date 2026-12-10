-- Search by meaning reads a page or task again at start only when its
-- document was written since it was indexed. Existing rows start stale, so the
-- first start after this migration checks everything once.
ALTER TABLE `semantic_items` ADD `stale` integer DEFAULT true NOT NULL;
--> statement-breakpoint
CREATE TRIGGER `page_docs_semantic_insert` AFTER INSERT ON `page_docs` BEGIN
	UPDATE `semantic_items` SET `stale` = 1 WHERE `kind` = 'page' AND `item_id` = new.`page_id`;
END;
--> statement-breakpoint
CREATE TRIGGER `page_docs_semantic_update` AFTER UPDATE OF `state` ON `page_docs` BEGIN
	UPDATE `semantic_items` SET `stale` = 1 WHERE `kind` = 'page' AND `item_id` = new.`page_id`;
END;
--> statement-breakpoint
CREATE TRIGGER `task_docs_semantic_insert` AFTER INSERT ON `task_docs` BEGIN
	UPDATE `semantic_items` SET `stale` = 1 WHERE `kind` = 'task' AND `item_id` = new.`task_id`;
END;
--> statement-breakpoint
CREATE TRIGGER `task_docs_semantic_update` AFTER UPDATE OF `state` ON `task_docs` BEGIN
	UPDATE `semantic_items` SET `stale` = 1 WHERE `kind` = 'task' AND `item_id` = new.`task_id`;
END;
