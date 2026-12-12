-- Task dates take the database date shape (#1162): `"2026-12-31"` becomes
-- `{"start":"2026-12-31"}`, so a task's date property reads and edits like
-- a row's. Ids stay, so views, filters and agents keep working.
UPDATE `task_property_values`
SET `value` = json_object('start', json_extract(`value`, '$'))
WHERE json_type(`value`) = 'text'
  AND `property_id` IN (
    SELECT `id` FROM `properties`
    WHERE `project_id` IS NOT NULL AND `type` = 'date'
  );
