import { app } from 'electron';
import { resolve } from 'node:path';
import { registerApplicationScheme, startDesktop } from './index.ts';
import {
  executeNativeProbeCommand,
  parseNativeProbeCommand,
} from './native-probe.ts';

try {
  const probe = parseNativeProbeCommand(process.argv);
  if (probe) {
    executeNativeProbeCommand(
      probe,
      { packaged: app.isPackaged, appPath: app.getAppPath() },
      resolve(__dirname, '../../fixtures/native-sqlite'),
    );
    app.exit(0);
  } else {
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
