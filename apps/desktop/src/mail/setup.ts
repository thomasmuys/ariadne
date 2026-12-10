import { join } from 'node:path';
import { app, safeStorage } from 'electron';
import type { AppWindows } from '../app-windows.ts';
import type { HostClient } from '../host-client.ts';
import { CONNECT_MAIL_CHANNEL, DISCONNECT_MAIL_CHANNEL } from './channels.ts';
import { MailCredentials } from './credentials.ts';
import { SecretFile } from './secret-file.ts';

/** The main side of mail: the app password in the OS keychain. */
export function handleMail({
  windows,
  client,
}: {
  windows: AppWindows;
  client: HostClient;
}): void {
  const credentials = new MailCredentials(
    client,
    new SecretFile(join(app.getPath('userData'), 'mail-password'), safeStorage),
  );
  credentials.follow();
  windows.handle(CONNECT_MAIL_CHANNEL, (_event, login) =>
    credentials.connect(login),
  );
  windows.handle(DISCONNECT_MAIL_CHANNEL, () => credentials.disconnect());
}
