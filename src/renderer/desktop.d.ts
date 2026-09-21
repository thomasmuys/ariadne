import type { DesktopBridge } from '../contracts/index.ts';
declare global {
  interface Window {
    readonly ariadne?: DesktopBridge;
  }
}
