import { z } from 'zod';

/** Version of the wire protocol between the host and its clients. */
export const PROTOCOL_VERSION = 1;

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
