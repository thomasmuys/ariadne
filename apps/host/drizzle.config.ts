import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  dialect: 'sqlite',
  schema: [
    './src/db/schema.ts',
    './src/db/custom-fields-schema.ts',
    './src/db/saved-views-schema.ts',
    './src/db/calendars-schema.ts',
  ],
  out: './drizzle',
});
