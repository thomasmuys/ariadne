// Presentation fixtures only. Replace this read port with the validated desktop
// adapter when real content operations exist; no user data is stored here.
export interface ItemView {
  readonly id: string;
  readonly title: string;
  readonly text: string;
}

export interface ItemReader {
  readItem(itemId: string, signal: AbortSignal): Promise<ItemView | null>;
}

export const welcomeId = 'sample-01';
export const recoveryId = 'sample-02';

export function createSampleReader(): ItemReader {
  let recoveryFailed = false;
  return {
    readItem(itemId, signal) {
      return new Promise((resolve, reject) => {
        const abort = (): void => {
          clearTimeout(timer);
          reject(new Error('Read cancelled'));
        };
        const timer = setTimeout(() => {
          signal.removeEventListener('abort', abort);
          if (itemId === recoveryId && !recoveryFailed) {
            recoveryFailed = true;
            reject(new Error('Sample read failure'));
          } else if (itemId === welcomeId || itemId === recoveryId) {
            resolve({
              id: itemId,
              title:
                itemId === welcomeId ? 'A place to begin' : 'Back on track',
              text:
                itemId === welcomeId
                  ? 'Ariadne brings your notes and projects into one personal workspace. This sample page is read-only.'
                  : 'The sample page has loaded. Retrying kept the same item link and did not change any content.',
            });
          } else resolve(null);
        }, 300);
        if (signal.aborted) abort();
        else signal.addEventListener('abort', abort, { once: true });
      });
    },
  };
}
