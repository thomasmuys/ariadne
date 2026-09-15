ALTER TABLE probe_records ADD COLUMN note TEXT;
--> statement-breakpoint
UPDATE probe_records SET note = 'additive migration retained the original';
