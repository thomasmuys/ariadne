import { describe, expect, it, vi } from 'vitest';
import {
  answerSummary,
  checkAnswer,
  checkedKind,
  decide,
  MAX_PERMISSION_SITES,
  originOf,
  parsePermissionFile,
  parseSitePermissionAction,
  promptText,
  requestedKinds,
  siteName,
  SitePermissionStore,
} from './site-permissions.ts';

describe('originOf and siteName', () => {
  it('keeps the origin of web pages only and names it by host', () => {
    expect(originOf('https://Meet.Example.com/abc?x=1')).toBe(
      'https://meet.example.com',
    );
    expect(originOf('http://localhost:3000/app')).toBe('http://localhost:3000');
    expect(originOf('file:///etc/passwd')).toBeUndefined();
    expect(originOf('not a url')).toBeUndefined();
    expect(siteName('https://meet.example.com')).toBe('meet.example.com');
    expect(siteName('http://localhost:3000')).toBe('http://localhost:3000');
  });
});

describe('requestedKinds and checkedKind', () => {
  it('maps Electron’s permissions to what the user answers', () => {
    expect(requestedKinds('fullscreen')).toBe('always');
    expect(requestedKinds('clipboard-sanitized-write')).toBe('always');
    expect(requestedKinds('media', ['video', 'audio'])).toEqual([
      'camera',
      'microphone',
    ]);
    expect(requestedKinds('media', ['audio'])).toEqual(['microphone']);
    expect(requestedKinds('media', [])).toBeUndefined();
    expect(requestedKinds('notifications')).toEqual(['notifications']);
    expect(requestedKinds('geolocation')).toEqual(['location']);
    expect(requestedKinds('clipboard-read')).toEqual(['clipboard-read']);
    // Anything else is refused without asking.
    expect(requestedKinds('display-capture', ['video'])).toBeUndefined();
    expect(requestedKinds('midiSysex')).toBeUndefined();
    expect(checkedKind('media', 'video')).toBe('camera');
    expect(checkedKind('media', 'unknown')).toBeUndefined();
    expect(checkedKind('fullscreen', undefined)).toBe('always');
    expect(checkedKind('usb', undefined)).toBeUndefined();
  });
});

describe('decide and checkAnswer', () => {
  it('refuses when any is blocked, grants when all are allowed, else asks the rest', () => {
    expect(decide({}, ['camera', 'microphone'])).toEqual([
      'camera',
      'microphone',
    ]);
    expect(decide({ camera: 'allow' }, ['camera', 'microphone'])).toEqual([
      'microphone',
    ]);
    expect(decide({ camera: 'allow', microphone: 'allow' }, ['camera'])).toBe(
      true,
    );
    expect(decide({ microphone: 'block' }, ['camera', 'microphone'])).toBe(
      false,
    );
  });

  it('lets pages see unanswered kinds as askable, but not the clipboard', () => {
    expect(checkAnswer({}, 'notifications')).toBe(true);
    expect(checkAnswer({}, 'camera')).toBe(true);
    expect(checkAnswer({}, 'clipboard-read')).toBe(false);
    expect(checkAnswer({ 'clipboard-read': 'allow' }, 'clipboard-read')).toBe(
      true,
    );
    expect(checkAnswer({ notifications: 'block' }, 'notifications')).toBe(
      false,
    );
  });
});

describe('words', () => {
  it('says what a site wants and what it was answered', () => {
    expect(promptText(['camera', 'microphone'])).toBe(
      'use your camera and microphone',
    );
    expect(promptText(['notifications'])).toBe('show notifications');
    expect(promptText(['microphone', 'location', 'clipboard-read'])).toBe(
      'use your microphone, know your location and see text and images you copied',
    );
    expect(answerSummary({ location: 'block', camera: 'allow' })).toBe(
      'Camera allowed, Location blocked',
    );
  });
});

describe('parsePermissionFile and parseSitePermissionAction', () => {
  it('keeps only known kinds, answers and web origins', () => {
    const parsed = parsePermissionFile({
      profiles: {
        personal: {
          'https://meet.example': {
            camera: 'allow',
            microphone: 'maybe',
            usb: 'allow',
          },
          'https://bad.example/path': { camera: 'allow' },
          'javascript:alert(1)': { camera: 'allow' },
          'https://empty.example': {},
        },
        broken: 'yes',
      },
    });
    expect([...parsed.keys()]).toEqual(['personal']);
    expect(Object.fromEntries(parsed.get('personal')!)).toEqual({
      'https://meet.example': { camera: 'allow' },
    });
    expect(parsePermissionFile('nonsense').size).toBe(0);
  });

  it('accepts a reset of a web origin only', () => {
    expect(
      parseSitePermissionAction({
        type: 'reset',
        profile: 'personal',
        origin: 'https://meet.example',
      }),
    ).toEqual({
      type: 'reset',
      profile: 'personal',
      origin: 'https://meet.example',
    });
    expect(
      parseSitePermissionAction({
        type: 'reset',
        profile: 'personal',
        origin: 'https://meet.example/x',
      }),
    ).toBeUndefined();
    expect(parseSitePermissionAction({ type: 'allow' })).toBeUndefined();
  });
});

describe('SitePermissionStore', () => {
  it('keeps answers per site and profile, saves each change and resets', () => {
    const save = vi.fn();
    const store = new SitePermissionStore({ saved: undefined, save });
    const changed = vi.fn();
    store.onChange(changed);
    store.set(
      'personal',
      'https://meet.example',
      ['camera', 'microphone'],
      'allow',
    );
    store.set('work', 'https://meet.example', ['camera'], 'block');
    expect(store.answers('personal', 'https://meet.example')).toEqual({
      camera: 'allow',
      microphone: 'allow',
    });
    expect(store.answers('work', 'https://meet.example')).toEqual({
      camera: 'block',
    });
    expect(changed).toHaveBeenCalledTimes(2);
    expect(save).toHaveBeenLastCalledWith({
      profiles: {
        personal: {
          'https://meet.example': { camera: 'allow', microphone: 'allow' },
        },
        work: { 'https://meet.example': { camera: 'block' } },
      },
    });
    const before = store.state().version;
    store.reset('personal', 'https://meet.example');
    expect(store.answers('personal', 'https://meet.example')).toEqual({});
    expect(store.state()).toMatchObject({
      version: before + 1,
      sites: [
        {
          profile: 'work',
          origin: 'https://meet.example',
          answers: { camera: 'block' },
        },
      ],
    });
    // Nothing to reset: no change, no save.
    save.mockClear();
    store.reset('personal', 'https://meet.example');
    expect(save).not.toHaveBeenCalled();
    store.forget('work');
    expect(store.state().sites).toEqual([]);
  });

  it('reads the saved file and forgets the oldest sites past the cap', () => {
    const store = new SitePermissionStore({
      saved: {
        profiles: {
          personal: { 'https://old.example': { location: 'block' } },
        },
      },
      save: vi.fn(),
    });
    expect(store.answers('personal', 'https://old.example')).toEqual({
      location: 'block',
    });
    for (let i = 0; i < MAX_PERMISSION_SITES; i++) {
      store.set(
        'personal',
        `https://s${i}.example`,
        ['notifications'],
        'allow',
      );
    }
    expect(store.answers('personal', 'https://old.example')).toEqual({});
    expect(store.state().sites).toHaveLength(MAX_PERMISSION_SITES);
    expect(store.state().sites[0]?.origin).toBe(
      `https://s${MAX_PERMISSION_SITES - 1}.example`,
    );
  });
});
