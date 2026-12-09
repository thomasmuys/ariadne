// A stand-in for the host that answers `health` until a client sends
// `hang`, then blocks its event loop for good, like a host stuck in a loop.
import { WebSocketServer } from 'ws';

const startedAt = new Date().toISOString();
const wss = new WebSocketServer({
  host: '127.0.0.1',
  port: 0,
  handleProtocols: (protocols) =>
    protocols.has('ariadne.v1') ? 'ariadne.v1' : false,
});
wss.on('listening', () => {
  process.send({ type: 'ready', url: `ws://127.0.0.1:${wss.address().port}` });
});
wss.on('connection', (socket) => {
  socket.on('message', (data) => {
    const message = JSON.parse(data.toString());
    if (message.method === 'hang') {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);
    }
    socket.send(
      JSON.stringify({
        type: 'response',
        id: message.id,
        result: {
          status: 'ok',
          protocolVersion: 1,
          hostVersion: String(process.pid),
          startedAt,
        },
      }),
    );
  });
});
process.on('message', (message) => {
  if (message?.type === 'shutdown') process.exit(0);
});
process.on('disconnect', () => process.exit(0));
// Like the real host, which closes cleanly on SIGTERM; hung, it never does.
process.on('SIGTERM', () => process.exit(0));
