import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import type { AddressInfo } from 'node:net';

/**
 * A stand-in for a local model server (Ollama's OpenAI-compatible API) in
 * tests and end-to-end runs: it lists its models and streams a short
 * answer that names the model and repeats the question.
 */
export interface LocalModelStandIn {
  /** The address to give Ariadne, ending in `/v1`. */
  url: string;
  /** The bodies of the chat requests it got. */
  requests: Record<string, unknown>[];
  close(): Promise<void>;
}

export interface LocalModelStandInOptions {
  models: string[];
  /** Models that refuse requests with tools, as Ollama does for many. */
  noTools?: string[];
  port?: number;
}

export async function startLocalModelStandIn({
  models,
  noTools = [],
  port = 0,
}: LocalModelStandInOptions): Promise<LocalModelStandIn> {
  const requests: Record<string, unknown>[] = [];
  const server: Server = createServer((req, res) => {
    req.on('error', () => res.destroy());
    if (req.method === 'GET' && req.url === '/v1/models') {
      const data = models.map((id) => ({ id, object: 'model' }));
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ object: 'list', data }));
      return;
    }
    if (req.method === 'POST' && req.url === '/v1/chat/completions') {
      void readJson(req).then(
        (body) => {
          requests.push(body);
          const model = String(body.model);
          const refuse = (status: number, message: string) => {
            res.writeHead(status, { 'content-type': 'application/json' });
            res.end(JSON.stringify({ error: { message, type: 'api_error' } }));
          };
          if (!models.includes(model)) {
            refuse(404, `model "${model}" not found, try pulling it first`);
          } else if (body.tools && noTools.includes(model)) {
            refuse(
              400,
              `registry.ollama.ai/library/${model} does not support tools`,
            );
          } else {
            stream(res, model, `${model} says: ${lastQuestion(body)}`);
          }
        },
        () => res.writeHead(400).end('Bad JSON'),
      );
      return;
    }
    res.writeHead(404).end('404 page not found');
  });
  server.on('error', () => undefined);
  await new Promise<void>((resolve) =>
    server.listen(port, '127.0.0.1', resolve),
  );
  const { port: bound } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${bound}/v1`,
    requests,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

async function readJson(
  req: IncomingMessage,
): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req as AsyncIterable<Buffer>) chunks.push(chunk);
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<
    string,
    unknown
  >;
}

function lastQuestion(body: Record<string, unknown>): string {
  const messages = Array.isArray(body.messages) ? body.messages : [];
  const last: unknown = messages.at(-1);
  return last && typeof last === 'object' && 'content' in last
    ? String(last.content)
    : '';
}

/** Streams `text` in two pieces, as Chat Completions server-sent events. */
function stream(res: ServerResponse, model: string, text: string): void {
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  const half = Math.ceil(text.length / 2);
  const chunk = (delta: object, finish: string | null) =>
    `data: ${JSON.stringify({
      id: 'chatcmpl-1',
      object: 'chat.completion.chunk',
      created: 0,
      model,
      choices: [{ index: 0, delta, finish_reason: finish }],
    })}\n\n`;
  res.write(chunk({ role: 'assistant', content: text.slice(0, half) }, null));
  res.write(chunk({ content: text.slice(half) }, null));
  res.write(chunk({}, 'stop'));
  res.end('data: [DONE]\n\n');
}
