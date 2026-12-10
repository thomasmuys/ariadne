import { hostSubprotocols, HostEvent, RpcResponse } from '@ariadne/contracts';
import { WebSocket } from 'ws';

/** A client that keeps answers and events apart. */
export async function connectClient(url: string, token: string) {
  const socket = new WebSocket(url, hostSubprotocols(token));
  socket.on('error', () => {});
  await new Promise((resolve) => socket.once('open', resolve));
  const events: HostEvent[] = [];
  const waiting = new Map<string, (response: RpcResponse) => void>();
  socket.on('message', (data) => {
    const text = new TextDecoder().decode(
      Array.isArray(data) ? Buffer.concat(data) : data,
    );
    const message = JSON.parse(text) as { type: string };
    if (message.type === 'event') events.push(HostEvent.parse(message));
    else {
      const response = RpcResponse.parse(message);
      waiting.get(response.id ?? '')?.(response);
    }
  });
  let next = 0;
  return {
    socket,
    events,
    call(method: string, params?: unknown): Promise<RpcResponse> {
      const id = String((next += 1));
      return new Promise((resolve) => {
        waiting.set(id, resolve);
        socket.send(JSON.stringify({ id, method, params }));
      });
    },
  };
}

/** The result of an answer, or undefined for an error. */
export const result = <T>(response: RpcResponse): T =>
  ('result' in response ? response.result : undefined) as T;
