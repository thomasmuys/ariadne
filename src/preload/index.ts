import { contextBridge, ipcRenderer } from 'electron';
import { isShellInfo, shellInfoChannel } from '../contracts/index.ts';
import type { DesktopBridge } from '../contracts/index.ts';

// Sandboxed preloads have limited Electron access. Never expose that object,
// events, arbitrary channels, paths, or an unvalidated main-process result.
if (
  process.isMainFrame &&
  location.href.split('#')[0] === 'ariadne://app/index.html'
) {
  const bridge: DesktopBridge = Object.freeze({
    async getShellInfo(...args: unknown[]) {
      if (args.length !== 0) throw new Error('Invalid shell-info request');
      const result: unknown = await ipcRenderer.invoke(shellInfoChannel);
      if (!isShellInfo(result)) throw new Error('Invalid shell-info response');
      return result;
    },
  });
  contextBridge.exposeInMainWorld('ariadne', bridge);
}
