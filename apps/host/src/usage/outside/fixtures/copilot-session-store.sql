-- Copilot CLI 1.0.125's session store, made by the real CLI (copilot -p and
-- copilot --acp on a stand-in model server); only the tables Ariadne reads.
CREATE TABLE schema_version (
                version INTEGER NOT NULL
            );
CREATE TABLE sessions (
                id TEXT PRIMARY KEY,
                cwd TEXT,
                repository TEXT,
                host_type TEXT,
                branch TEXT,
                summary TEXT,
                created_at TEXT DEFAULT (datetime('now')),
                updated_at TEXT DEFAULT (datetime('now'))
            );
CREATE INDEX idx_sessions_repo ON sessions(repository);
CREATE INDEX idx_sessions_cwd ON sessions(cwd);
CREATE TABLE assistant_usage_events (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                session_id TEXT NOT NULL REFERENCES sessions(id),
                turn_index INTEGER,
                agent_id TEXT,
                parent_tool_call_id TEXT,
                model TEXT NOT NULL,
                copilot_usage_model TEXT,
                input_tokens INTEGER,
                output_tokens INTEGER,
                cache_read_tokens INTEGER,
                cache_write_tokens INTEGER,
                reasoning_tokens INTEGER,
                total_nano_aiu INTEGER,
                request_multiplier REAL,
                duration_ms INTEGER,
                time_to_first_token_ms INTEGER,
                output_ttft_ms REAL,
                inter_token_latency_ms INTEGER,
                initiator TEXT,
                api_endpoint TEXT,
                reasoning_effort TEXT,
                finish_reason TEXT,
                content_filter_triggered INTEGER,
                token_details_json TEXT,
                created_at TEXT DEFAULT (datetime('now')),
                event_id TEXT
            );
CREATE INDEX idx_assistant_usage_events_session
                ON assistant_usage_events(session_id, id);
CREATE INDEX idx_assistant_usage_events_session_turn
                ON assistant_usage_events(session_id, turn_index);
CREATE INDEX idx_assistant_usage_events_model
                ON assistant_usage_events(model);
CREATE UNIQUE INDEX idx_assistant_usage_events_session_event
                ON assistant_usage_events(session_id, event_id);
INSERT INTO "schema_version" VALUES(11);
INSERT INTO "sessions" VALUES('9dc788c7-0fe9-4fa7-b82e-0d2d9d97d48e','/tmp',NULL,NULL,NULL,'say hi','2026-12-11T21:50:40.401Z','2026-12-11T21:50:40.540Z');
INSERT INTO "sessions" VALUES('30eb5d8c-0633-42b6-8d31-b1fe9eb3c47b','/tmp/acpcwd',NULL,NULL,NULL,'say hi','2026-12-11T21:51:02.399Z','2026-12-11T21:51:02.451Z');
INSERT INTO "assistant_usage_events" VALUES(1,'9dc788c7-0fe9-4fa7-b82e-0d2d9d97d48e',0,NULL,NULL,'fake-model',NULL,1234,56,1000,0,7,NULL,0.0,8,7.241903,7.242115,0.094949499999999992,'user','/chat/completions',NULL,'stop',0,NULL,'2026-12-11T21:50:40.557Z','417e0c15-52ab-4727-ba21-d51f3622bec6');
INSERT INTO "assistant_usage_events" VALUES(2,'30eb5d8c-0633-42b6-8d31-b1fe9eb3c47b',0,NULL,NULL,'fake-model',NULL,1234,56,1000,0,7,NULL,0.0,6,4.7173159999999994,4.7175559999999992,0.112531,'user','/chat/completions',NULL,'stop',0,NULL,'2026-12-11T21:51:02.466Z','777de612-76b1-4325-9cbe-d3d589a60d28');
