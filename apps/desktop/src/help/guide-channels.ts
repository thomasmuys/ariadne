import type { RendererIpc } from '../bridge-ipc.ts';
import type { GuideBundle } from './guide.ts';

/** A window asks main for the user guide the app was built with. */
export const GUIDE_CHANNEL = 'ariadne:guide';

export interface HelpApi {
  /** The guide this build ships, for the Help section. */
  guide(): Promise<GuideBundle>;
}

export function helpApi(ipc: RendererIpc): HelpApi {
  return {
    guide: () => ipc.invoke(GUIDE_CHANNEL) as Promise<GuideBundle>,
  };
}
