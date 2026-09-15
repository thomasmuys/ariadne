UPDATE probe_records SET payload = 'must roll back';
--> statement-breakpoint
SELECT probe_attempt(payload, (SELECT count(*) FROM __drizzle_migrations)) FROM probe_records;
--> statement-breakpoint
INSERT INTO deliberately_missing_probe_table VALUES (1);
