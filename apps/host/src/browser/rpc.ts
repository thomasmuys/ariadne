import type { RpcMethodName } from '@ariadne/contracts';
import type { RpcHandlers } from '../rpc.ts';
import type { BrowserBridge } from './bridge.ts';

type BrowserMethod = Extract<RpcMethodName, `browser.${string}`>;

/** The `browser.*` RPC methods the desktop app calls to serve its tabs. */
export function browserHandlers<C>(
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
