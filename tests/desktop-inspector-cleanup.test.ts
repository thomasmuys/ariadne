import { ChildProcess } from 'node:child_process';
import { expect, it, vi } from 'vitest';
import { DesktopInspector } from '../tooling/desktop-inspector.ts';

function fixture(readyState: number) {
  const child = new ChildProcess();
  const socket = Object.assign(new EventTarget(), {
    readyState,
    close: vi.fn(),
  });
  // Exercise the transport boundary directly without spawning a desktop or
  // exposing a product/testing constructor merely for this regression.
  const inspector = Reflect.construct(DesktopInspector, [
    child,
    socket,
    [],
  ]) as DesktopInspector;
  const evaluate = vi.spyOn(inspector, 'evaluate').mockResolvedValue(undefined);
  return { inspector, child, socket, evaluate };
}

it.each([WebSocket.CLOSING, WebSocket.CLOSED])(
  'does not send shutdown evaluation over a disconnected transport (%s)',
  async (state) => {
    const { inspector, child, socket, evaluate } = fixture(state);
    const closing = inspector.close();
    // A naturally exiting child still gets its existing cleanup wait. The
    // disconnected transport must not introduce an inspector request/timeout.
    Object.defineProperty(child, 'exitCode', { value: 0 });
    await closing;
    expect(evaluate).not.toHaveBeenCalled();
    expect(socket.close).toHaveBeenCalledOnce();
    expect(child.exitCode).toBe(0);
  },
);

it('keeps normal application shutdown for an open inspector', async () => {
  const { inspector, child, evaluate } = fixture(WebSocket.OPEN);
  evaluate.mockImplementation(() => {
    Object.defineProperty(child, 'exitCode', { value: 0 });
    return Promise.resolve(undefined);
  });
  await inspector.close();
  expect(evaluate).toHaveBeenCalledExactlyOnceWith(
    'globalThis.__smokeElectron.app.quit(); undefined',
  );
});

it('waits for delayed application-module readiness using the remaining startup allowance', async () => {
  const { inspector, evaluate } = fixture(WebSocket.OPEN);
  evaluate
    .mockResolvedValueOnce(false)
    .mockResolvedValueOnce(true)
    .mockResolvedValueOnce(undefined);
  await inspector.initializeApplication(performance.now() + 1_000);
  expect(evaluate).toHaveBeenCalledTimes(3);
  expect(evaluate.mock.calls[0]?.[0]).toContain('Boolean(process.mainModule');
  expect(evaluate.mock.calls[2]?.[0]).toContain("require('electron')");
  const firstAllowance = evaluate.mock.calls[0]?.[1];
  const lastAllowance = evaluate.mock.calls[2]?.[1];
  expect(firstAllowance).toBeLessThanOrEqual(1_000);
  expect(lastAllowance).toBeGreaterThan(0);
  expect(lastAllowance).toBeLessThan(Number(firstAllowance));
});

it('fails when the application module never appears without renewing its deadline', async () => {
  const { inspector, evaluate } = fixture(WebSocket.OPEN);
  evaluate.mockResolvedValue(false);
  await expect(
    inspector.initializeApplication(performance.now() + 20),
  ).rejects.toThrow('startup deadline exceeded');
  expect(
    evaluate.mock.calls.some(([expression]) =>
      expression.includes("require('electron')"),
    ),
  ).toBe(false);
});

it('preserves permanent module-loading errors instead of treating them as not ready', async () => {
  const { inspector, evaluate } = fixture(WebSocket.OPEN);
  const failure = new Error('Permanent module-loader failure');
  evaluate.mockResolvedValueOnce(true).mockRejectedValueOnce(failure);
  await expect(
    inspector.initializeApplication(performance.now() + 1_000),
  ).rejects.toBe(failure);
  expect(evaluate).toHaveBeenCalledTimes(2);
});

it('fails immediately if the child exits before application readiness', async () => {
  const { inspector, child, evaluate } = fixture(WebSocket.OPEN);
  Object.defineProperty(child, 'exitCode', { value: 1 });
  await expect(
    inspector.initializeApplication(performance.now() + 1_000),
  ).rejects.toThrow('exited before application readiness');
  expect(evaluate).not.toHaveBeenCalled();
});
