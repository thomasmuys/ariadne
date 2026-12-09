/**
 * Remembers which window started each chat reply. Windows share one host
 * connection, so the host sends every reply to the main process and main
 * passes each one only to the window that asked.
 */
export class ChatRoutes<Window> {
  #owners = new Map<string, Window>();

  /** Records a new chat. False when that id is already in use. */
  start(chatId: string, owner: Window): boolean {
    if (this.#owners.has(chatId)) return false;
    this.#owners.set(chatId, owner);
    return true;
  }

  owner(chatId: string): Window | undefined {
    return this.#owners.get(chatId);
  }

  /** Forgets a chat that ended. */
  finish(chatId: string): void {
    this.#owners.delete(chatId);
  }

  /** Forgets and returns the chats a window started, when it goes away. */
  release(owner: Window): string[] {
    const ids = [...this.#owners]
      .filter(([, window]) => window === owner)
      .map(([id]) => id);
    for (const id of ids) this.#owners.delete(id);
    return ids;
  }

  /** Forgets every chat, when the host connection drops. */
  drain(): [string, Window][] {
    const all = [...this.#owners];
    this.#owners.clear();
    return all;
  }
}
