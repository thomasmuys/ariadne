import { app } from 'electron';
import { resolve } from 'node:path';
import { registerApplicationScheme, startDesktop } from './index.ts';

registerApplicationScheme();
app.on('window-all-closed', () => {
  app.quit();
});
void startDesktop(resolve(__dirname, '..'));
