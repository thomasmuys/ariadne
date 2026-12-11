import { afterEach, describe, expect, it, vi } from 'vitest';
import { sharedListener, type RendererIpc } from './bridge-ipc.ts';

type Handler = (event: unknown, ...args: unknown[]) => void;

function fakeIpc() {
  const handlers = new Set<Handler>();
  const ipc: RendererIpc = {
    invoke: () => Promise.resolve(undefined),
    send: () => undefined,
    on: (_channel, handler) => handlers.add(handler),
    off: (_channel, handler) => handlers.delete(handler),
  };
  const fromMain = (value: unknown) => {
    for (const handler of handlers) handler({}, value);
  };
  return { ipc, handlers, fromMain };
}

describe('sharedListener', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('subscribes the same function twice as two subscribers', () => {
    const { ipc, handlers, fromMain } = fakeIpc();
    const subscribe = sharedListener<number>(ipc, 'numbers');
    const heard: number[] = [];
    const listener = (value: number) => heard.push(value);
    const first = subscribe(listener);
    subscribe(listener);
    expect(handlers.size).toBe(1);
    fromMain(1);
    first();
    fromMain(2);
    expect(heard).toEqual([1, 1, 2]);
  });

  it('hands nothing more to a subscriber removed while a value is handed out', () => {
    const { ipc, fromMain } = fakeIpc();
    const subscribe = sharedListener<number>(ipc, 'numbers');
    const heard: string[] = [];
    let stopSecond = () => {};
    subscribe((value) => {
      heard.push(`a${value}`);
      stopSecond();
    });
    stopSecond = subscribe((value) => heard.push(`b${value}`));
    fromMain(1);
    fromMain(2);
    expect(heard).toEqual(['a1', 'a2']);
  });

  it('still hands the value to the others when one subscriber throws', async () => {
    const { ipc, fromMain } = fakeIpc();
    const subscribe = sharedListener<number>(ipc, 'numbers');
    const thrown: unknown[] = [];
    vi.spyOn(globalThis, 'queueMicrotask').mockImplementation((task) => {
      try {
        task();
      } catch (error) {
        thrown.push(error);
      }
    });
    const heard: number[] = [];
    subscribe(() => {
      throw new Error('view broke');
    });
    subscribe((value) => heard.push(value));
    fromMain(1);
    expect(heard).toEqual([1]);
    expect(thrown).toEqual([new Error('view broke')]);
  });
});
