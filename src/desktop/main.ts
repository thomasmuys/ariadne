import { app } from 'electron';
import { basename, resolve } from 'node:path';
import { registerApplicationScheme, startDesktop } from './index.ts';
import { handleSquirrelEvent, squirrelAction } from './squirrel-events.ts';
import {
  executeNativeProbeCommand,
  parseNativeProbeCommand,
} from './native-probe.ts';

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
    if (process.platform === 'win32' && app.isPackaged) {
      app.setAppUserModelId(
        `com.squirrel.${app.getName()}.${basename(process.execPath, '.exe')}`,
      );
    }
    registerApplicationScheme();
    app.on('window-all-closed', () => {
      app.quit();
    });
    void startDesktop(resolve(__dirname, '..'));
  }
} catch (error) {
  console.error(error);
  app.exit(1);
}
