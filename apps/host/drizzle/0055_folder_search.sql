-- Whether search inside files reads a linked folder. Folders linked before
-- this were already read, so they start on.
ALTER TABLE `project_folders` ADD `search_inside` integer DEFAULT true NOT NULL;
