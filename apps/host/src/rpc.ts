import {
  RpcMethods,
  RpcRequest,
  type RpcErrorCode,
  type RpcMethodName,
  type RpcParams,
  type RpcResponse,
  type RpcResult,
} from '@ariadne/contracts';

/** The implementation of every method in `RpcMethods`. */
export type RpcHandlers<Context = unknown> = {
  [M in RpcMethodName]: (
    params: RpcParams<M>,
    context: Context,
  ) => RpcResult<M> | Promise<RpcResult<M>>;
};

/** Throw from a handler to answer with a specific error code and message. */
export class RpcError extends Error {
  readonly code: RpcErrorCode;
  constructor(code: RpcErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

function failure(
  id: string | null,
  code: RpcErrorCode,
  message: string,
): RpcResponse {
  return { type: 'response', id, error: { code, message } };
}

function isMethod(name: string): name is RpcMethodName {
  return Object.hasOwn(RpcMethods, name);
}

/**
 * Handles one raw message from a client and returns the response to send.
 * Never throws: every failure becomes an error response.
 */
export async function handleRpcMessage<Context>(
  raw: string,
  handlers: RpcHandlers<Context>,
  context: Context,
): Promise<RpcResponse> {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return failure(null, 'parse_error', 'Message is not valid JSON');
  }

  const request = RpcRequest.safeParse(json);
  if (!request.success) {
    const id =
      typeof json === 'object' &&
      json !== null &&
      'id' in json &&
      typeof json.id === 'string' &&
      json.id.length > 0
        ? json.id
        : null;
    return failure(id, 'invalid_request', 'Message is not a valid RPC request');
  }

  const { id, method, params } = request.data;
  if (!isMethod(method)) {
    return failure(id, 'method_not_found', `Unknown method: ${method}`);
  }

  const spec = RpcMethods[method];
  const parsedParams = spec.params.safeParse(params);
  if (!parsedParams.success) {
    return failure(id, 'invalid_params', `Invalid params for ${method}`);
  }

  try {
    // Each handler takes its own method's params; parsing above guarantees them.
    const handler = handlers[method] as (
      params: unknown,
      context: Context,
    ) => unknown;
    const result = await handler(parsedParams.data, context);
    return { type: 'response', id, result: spec.result.parse(result) };
  } catch (error) {
    if (error instanceof RpcError)
      return failure(id, error.code, error.message);
    console.error(`[host] ${method} failed`, error);
    return failure(id, 'internal_error', `${method} failed`);
  }
}
