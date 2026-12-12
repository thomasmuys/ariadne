-- Older feeds only recorded the series UID in the occurrence id, followed
-- by "/" and ical.js's date, floating time or UTC recurrence time. New
-- fetches know the series even when a single event has a date-like UID.
-- This is a guess for rows stored before: a standalone event whose UID ends in
-- "/<date>" may be grouped wrongly. The next sync of its calendar replaces
-- every row (saveFetch) and repairs it.
UPDATE calendar_events SET series_id = CASE
  WHEN id GLOB '*/[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' THEN substr(id, 1, length(id) - 11)
  WHEN id GLOB '*/[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9]' THEN substr(id, 1, length(id) - 20)
  WHEN id GLOB '*/[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9]Z' THEN substr(id, 1, length(id) - 21)
END WHERE instr(id, '/') > 0;
--> statement-breakpoint
-- External content avoids keeping a second copy of long invitations.
CREATE VIRTUAL TABLE calendar_event_search USING fts5(
  title, location, description,
  content = 'calendar_events',
  tokenize = 'unicode61 remove_diacritics 2'
);
--> statement-breakpoint
INSERT INTO calendar_event_search(calendar_event_search) VALUES ('rebuild');
--> statement-breakpoint
CREATE TRIGGER calendar_search_insert AFTER INSERT ON calendar_events BEGIN
  INSERT INTO calendar_event_search(rowid, title, location, description)
  VALUES (new.rowid, new.title, new.location, new.description);
END;
--> statement-breakpoint
CREATE TRIGGER calendar_search_delete AFTER DELETE ON calendar_events BEGIN
  INSERT INTO calendar_event_search(calendar_event_search, rowid, title, location, description)
  VALUES ('delete', old.rowid, old.title, old.location, old.description);
END;
--> statement-breakpoint
CREATE TRIGGER calendar_search_update AFTER UPDATE OF title, location, description ON calendar_events BEGIN
  INSERT INTO calendar_event_search(calendar_event_search, rowid, title, location, description)
  VALUES ('delete', old.rowid, old.title, old.location, old.description);
  INSERT INTO calendar_event_search(rowid, title, location, description)
  VALUES (new.rowid, new.title, new.location, new.description);
END;
