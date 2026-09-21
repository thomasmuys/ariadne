import * as Dialog from '@radix-ui/react-dialog';
import { useEffect, useRef, useState } from 'react';
import { defaultAppearance } from '../contracts/index.ts';
import type { AppearancePreferences } from '../contracts/index.ts';
import { readAppearance, writeAppearance } from './appearance.ts';

export function AppearanceControls() {
  const [preferences, setPreferences] = useState(defaultAppearance);
  const [status, setStatus] = useState<
    'loading' | 'ready' | 'saving' | 'load-error' | 'save-error'
  >('loading');
  useEffect(() => {
    let active = true;
    void readAppearance().then(
      (value) => {
        if (active) {
          setPreferences(value);
          setStatus('ready');
        }
      },
      () => {
        if (active) setStatus('load-error');
      },
    );
    return () => {
      active = false;
    };
  }, []);
  useEffect(() => {
    document.documentElement.dataset.density = preferences.density;
    document.documentElement.dataset.textSize = preferences.textSize;
  }, [preferences]);
  const pendingSave = useRef(Promise.resolve());
  const saveVersion = useRef(0);
  const save = async (value: AppearancePreferences) => {
    setPreferences(value);
    setStatus('saving');
    const version = ++saveVersion.current;
    const operation = pendingSave.current.then(() => writeAppearance(value));
    pendingSave.current = operation.catch(() => undefined);
    try {
      await operation;
      if (version === saveVersion.current) setStatus('ready');
    } catch {
      if (version === saveVersion.current) setStatus('save-error');
    }
  };
  return (
    <Dialog.Root>
      <Dialog.Trigger className="button-secondary">Appearance</Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="dialog-overlay" />
        <Dialog.Content className="dialog-content help-dialog appearance-dialog">
          <Dialog.Title>Appearance</Dialog.Title>
          <div className="dialog-body">
            <Dialog.Description>
              Choose spacing and readable text for this device. Changes apply
              immediately.
            </Dialog.Description>
            <fieldset
              disabled={status === 'loading' || status === 'load-error'}
            >
              <legend>Spacing</legend>
              {(['comfortable', 'compact'] as const).map((density) => (
                <label className="appearance-choice" key={density}>
                  <input
                    type="radio"
                    name="density"
                    value={density}
                    checked={preferences.density === density}
                    onChange={() => {
                      void save({ ...preferences, density });
                    }}
                  />
                  {density === 'comfortable' ? 'Comfortable' : 'Compact'}
                </label>
              ))}
            </fieldset>
            <fieldset
              disabled={status === 'loading' || status === 'load-error'}
            >
              <legend>Text size</legend>
              {(['standard', 'large', 'extra-large'] as const).map(
                (textSize, index) => (
                  <label className="appearance-choice" key={textSize}>
                    <input
                      type="radio"
                      name="text-size"
                      value={textSize}
                      checked={preferences.textSize === textSize}
                      onChange={() => {
                        void save({ ...preferences, textSize });
                      }}
                    />
                    {
                      ['Standard (100%)', 'Large (125%)', 'Extra large (150%)'][
                        index
                      ]
                    }
                  </label>
                ),
              )}
            </fieldset>
            <p role="status">
              {status === 'loading'
                ? 'Loading preferences…'
                : status === 'saving'
                  ? 'Saving…'
                  : status === 'ready'
                    ? 'Preferences saved on this device.'
                    : status === 'load-error'
                      ? 'Saved preferences could not be loaded. Default appearance is in use. Reset to replace the saved preferences.'
                      : 'Changes apply for this session but could not be saved. Try again.'}
            </p>
            {status === 'save-error' && (
              <button
                type="button"
                onClick={() => {
                  void save(preferences);
                }}
              >
                Retry saving
              </button>
            )}
            <button
              className="button-secondary"
              type="button"
              disabled={status === 'loading'}
              onClick={() => {
                void save(defaultAppearance);
              }}
            >
              Reset appearance
            </button>
          </div>
          <div className="dialog-actions">
            <Dialog.Close asChild>
              <button type="button">Done</button>
            </Dialog.Close>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
