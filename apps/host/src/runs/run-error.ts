import { RpcError } from '../rpc.ts';

/** A request about runs that cannot be done, such as a missing run. */
export class RunError extends RpcError {
  constructor(message: string) {
    super('bad_request', message);
  }
}
