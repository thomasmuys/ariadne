import { expect, it } from 'vitest';
import { openDatabase } from '../db/index.ts';
import { mailMessages } from '../db/mail-schema.ts';
import { MailSnoozes } from './snoozes.ts';
import { MailStore } from './store.ts';

it('restores a previously woken conversation to its inbox position on Unsnooze', ({
  onTestFinished,
}) => {
  const database = openDatabase(':memory:');
  onTestFinished(() => database.close());
  const { db } = database;
  const store = new MailStore(db);
  let now = new Date('2026-12-11T09:00:00Z');
  const snoozes = new MailSnoozes({ db, now: () => now });
  const lunch = 1;
  const sender = {
    fromName: 'Ann',
    fromAddress: 'ann@example.com',
    seen: true,
  };
  db.insert(mailMessages)
    .values([
      {
        ...sender,
        id: lunch,
        uid: 1,
        subject: 'Lunch',
        date: '2026-12-10T09:00:00.000Z',
      },
      {
        ...sender,
        uid: 2,
        subject: 'Report',
        date: '2026-12-10T10:00:00.000Z',
      },
    ])
    .run();

  const wakeTime = '2026-12-11T12:00:00.000Z';
  snoozes.snooze(lunch, wakeTime);
  now = new Date(wakeTime);
  snoozes.wake();
  const before = store.list();
  expect(before).toMatchObject([
    { subject: 'Lunch', wokeAt: wakeTime },
    { subject: 'Report' },
  ]);

  snoozes.snooze(lunch, '2026-12-12T08:00:00Z');
  expect(store.list().map((row) => row.subject)).toEqual(['Report']);
  snoozes.unsnooze(lunch);
  expect(store.list()).toEqual(before);
});
