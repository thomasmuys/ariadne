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
 * The host's answer to one request: a result or an error, never both.
 * `type` leaves room for host-pushed messages (events) on the same connection.
 * `id` is null only when the request was too broken to read its id.
 */
export const RpcResponse = z.union([
  z
    .object({
      type: z.literal('response'),
      id: z.string().min(1),
      result: z.unknown(),
    })
    .strict(),
  z
    .object({
      type: z.literal('response'),
      id: z.string().min(1).nullable(),
      error: z.object({ code: RpcErrorCode, message: z.string() }),
    })
    .strict(),
]);
export type RpcResponse = z.infer<typeof RpcResponse>;

/** Params for methods that take none. Generic clients often send `{}` or `null`. */
const NoParams = z
  .union([z.undefined(), z.null(), z.object({}).strict()])
  .transform(() => undefined);

/**
 * Every method the host serves, with the schema of its params and its result.
 * Both sides validate against these at the boundary.
 */
export const RpcMethods = {
  health: { params: NoParams, result: HealthResponse },
} as const;
export type RpcMethodName = keyof typeof RpcMethods;
export type RpcParams<M extends RpcMethodName> = z.output<
  (typeof RpcMethods)[M]['params']
>;
export type RpcResult<M extends RpcMethodName> = z.output<
  (typeof RpcMethods)[M]['result']
>;
