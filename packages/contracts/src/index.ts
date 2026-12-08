import { z } from 'zod';

/** Version of the wire protocol between the host and its clients. */
export const PROTOCOL_VERSION = 1;

/** Port the host listens on by default, on the loopback interface only. */
export const DEFAULT_HOST_PORT = 47700;

/** Address a client on the same machine uses to reach the host. */
export const DEFAULT_HOST_URL = `ws://127.0.0.1:${DEFAULT_HOST_PORT}`;

/** Reply to the `health` call every client makes when it connects to the host. */
export const HealthResponse = z.object({
  status: z.literal('ok'),
  protocolVersion: z.number().int().positive(),
  hostVersion: z.string().min(1),
  startedAt: z.iso.datetime(),
});
export type HealthResponse = z.infer<typeof HealthResponse>;

/** A request from a client to the host over the RPC connection. */
export const RpcRequest = z.object({
  id: z.string().min(1),
  method: z.string().min(1),
  params: z.unknown().optional(),
});
export type RpcRequest = z.infer<typeof RpcRequest>;

/** The host's answer to one request: a result or an error, never both. */
export const RpcResponse = z.union([
  z.object({ id: z.string().min(1), result: z.unknown() }),
  z.object({
    id: z.string().min(1),
    error: z.object({ code: z.string().min(1), message: z.string() }),
  }),
]);
export type RpcResponse = z.infer<typeof RpcResponse>;

/** Error codes the host puts in `RpcResponse.error.code`. */
export const RpcErrorCode = z.enum([
  'parse_error',
  'invalid_request',
  'method_not_found',
  'invalid_params',
  'internal_error',
]);
export type RpcErrorCode = z.infer<typeof RpcErrorCode>;

/**
 * Every method the host serves, with the schema of its params and its result.
 * Both sides validate against these at the boundary.
 */
export const RpcMethods = {
  health: { params: z.undefined(), result: HealthResponse },
} as const;
export type RpcMethodName = keyof typeof RpcMethods;
export type RpcParams<M extends RpcMethodName> = z.infer<
  (typeof RpcMethods)[M]['params']
>;
export type RpcResult<M extends RpcMethodName> = z.infer<
  (typeof RpcMethods)[M]['result']
>;
