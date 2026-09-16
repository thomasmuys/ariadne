import { app, dialog } from 'electron';
import { basename, dirname, resolve } from 'node:path';
import { registerApplicationScheme, startDesktop } from './index.ts';
import { configurePersonalData } from './personal-data.ts';
import { BackgroundService } from '../service/index.ts';
import { handleSquirrelEvent, squirrelAction } from './squirrel-events.ts';
import {
  executeNativeProbeCommand,
  parseNativeProbeCommand,
} from './native-probe.ts';

// Owned by the main process, never exposed through preload. The worker opens
// service resources; the renderer has no Node or database capability.
export const backgroundService = new BackgroundService(
  resolve(__dirname, '../service/worker.cjs'),
);

try {
  const squirrel = squirrelAction(process.platform, process.argv);
  const probe = squirrel ? null : parseNativeProbeCommand(process.argv);
  if (squirrel) {
    handleSquirrelEvent(squirrel, process.execPath, (code) => {
      app.exit(code);
    });
  } else if (probe) {
    executeNativeProbeCommand(
      probe,
      { packaged: app.isPackaged, appPath: app.getAppPath() },
      resolve(__dirname, '../../fixtures/native-sqlite'),
    );
    app.exit(0);
  } else {
    try {
      configurePersonalData(app, [
        resolve(__dirname, '../..'),
        app.isPackaged
          ? resolve(dirname(process.execPath), '..')
          : dirname(process.execPath),
      ]);
    } catch {
      dialog.showErrorBox(
        'Ariadne could not start',
        'The personal-data directory is unavailable or unsafe. Close Ariadne, restore access to its application-data directory, then reopen it. No content has been reset.',
      );
      throw new Error('Application-data initialization failed');
    }
    if (process.platform === 'win32' && app.isPackaged) {
      app.setAppUserModelId(
        `com.squirrel.${app.getName()}.${basename(process.execPath, '.exe')}`,
      );
    }
    registerApplicationScheme();
    let serviceStopped = false;
    app.on('will-quit', (event) => {
      // This event follows window unload (including its unsaved confirmation).
      // before-quit is too early: the editor can still cancel it.
      if (serviceStopped) return;
      event.preventDefault();
      void backgroundService.shutdown().then(() => {
        serviceStopped = true;
        app.quit();
      });
    });
    app.on('window-all-closed', () => {
      app.quit();
    });
    void startDesktop(resolve(__dirname, '..'));
  }
} catch (error) {
  console.error(error);
  app.exit(1);
}
