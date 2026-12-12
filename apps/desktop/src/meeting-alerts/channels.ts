import { listen, type RendererIpc } from '../bridge-ipc.ts';

/**
 * Main asks a window to show a meeting's details, after a click on its
 * notification. The id is the event's `{ calendarId, id, start }` as JSON.
 */
export const OPEN_EVENT_CHANNEL = 'ariadne:open-event';

/** Meeting notifications, which main shows as desktop notifications. */
export interface MeetingAlertsApi {
  /** The user clicked a meeting's notification: show that meeting. */
  onOpenEvent(listener: (event: string) => void): () => void;
}

export function meetingAlertsApi(ipc: RendererIpc): MeetingAlertsApi {
  return {
    onOpenEvent: (listener) => listen(ipc, OPEN_EVENT_CHANNEL, listener),
  };
}
