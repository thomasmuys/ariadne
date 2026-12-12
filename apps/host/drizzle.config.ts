import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  dialect: 'sqlite',
  schema: [
    './src/db/schema.ts',
    './src/db/databases-schema.ts',
    './src/db/calendars-schema.ts',
    './src/db/mail-schema.ts',
    './src/db/schedules-schema.ts',
    './src/db/prompts-schema.ts',
    './src/db/run-comments-schema.ts',
    './src/db/browser-schema.ts',
    './src/db/connections-schema.ts',
    './src/db/identities-schema.ts',
    './src/db/task-trash-schema.ts',
    './src/db/task-activity-schema.ts',
    './src/db/usage-schema.ts',
    './src/db/project-context-schema.ts',
    './src/db/needs-you-schema.ts',
  ],
  out: './drizzle',
});
