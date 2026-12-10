import type { RpcMethodName } from '@ariadne/contracts';
import {
  sendEvent,
  type Connection,
  type HostFeature,
} from '../host-feature.ts';
import type { RpcHandlers } from '../rpc.ts';
import { BrowserBridge } from './bridge.ts';

type BrowserMethod = Extract<RpcMethodName, `browser.${string}`>;

/** The desktop app's web tabs, served to agents through the host. */
export function browserFeature(): HostFeature<BrowserMethod> {
  const bridge = new BrowserBridge<Connection>(sendEvent);
  return {
    handlers: browserHandlers(bridge),
    disconnect: (connection) => bridge.drop(connection),
    agentTools: { browser: bridge },
  };
}

/** The `browser.*` RPC methods the desktop app calls to serve its tabs. */
function browserHandlers<C>(
  bridge: BrowserBridge<C>,
): Pick<RpcHandlers<C>, BrowserMethod> {
  return {
    'browser.serve': (_params, connection) => {
      bridge.serve(connection);
      return { serving: true };
    },
    'browser.answer': ({ requestId, answer }, connection) => ({
      accepted: bridge.answer(connection, requestId, answer),
    }),
  };
}
