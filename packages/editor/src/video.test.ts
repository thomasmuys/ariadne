// @vitest-environment happy-dom
import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { describe, expect, it } from 'vitest';
import { videoOnlyPaste } from './index.ts';
import { embedSrc, parseVideoUrl, VideoEmbed } from './video.ts';

describe('parseVideoUrl', () => {
  it.each([
    ['https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'dQw4w9WgXcQ', null],
    ['https://youtu.be/dQw4w9WgXcQ?t=90', 'dQw4w9WgXcQ', 90],
    ['https://m.youtube.com/watch?v=dQw4w9WgXcQ&t=1m30s', 'dQw4w9WgXcQ', 90],
    ['https://www.youtube.com/shorts/dQw4w9WgXcQ', 'dQw4w9WgXcQ', null],
    ['https://www.youtube.com/embed/dQw4w9WgXcQ?start=5', 'dQw4w9WgXcQ', 5],
    ['  https://music.youtube.com/watch?v=dQw4w9WgXcQ  ', 'dQw4w9WgXcQ', null],
  ])('reads YouTube link %s', (url, id, start) => {
    expect(parseVideoUrl(url)).toEqual({ provider: 'youtube', id, start });
  });

  it('reads Vimeo links', () => {
    expect(parseVideoUrl('https://vimeo.com/76979871')).toEqual({
      provider: 'vimeo',
      id: '76979871',
      start: null,
    });
    expect(parseVideoUrl('https://player.vimeo.com/video/76979871')?.id).toBe(
      '76979871',
    );
  });

  it.each([
    'https://www.youtube.com/watch?v=short',
    'https://www.youtube.com/channel/UC123',
    'https://evil.com/watch?v=dQw4w9WgXcQ',
    'https://youtube.com.evil.com/watch?v=dQw4w9WgXcQ',
    'javascript:alert(1)',
    'https://vimeo.com/channels/staffpicks',
    'not a url',
  ])('ignores %s', (url) => {
    expect(parseVideoUrl(url)).toBeUndefined();
  });
});

describe('embedSrc', () => {
  it('builds privacy-friendly player URLs from checked ids', () => {
    expect(
      embedSrc({ provider: 'youtube', id: 'dQw4w9WgXcQ', start: 90 }),
    ).toBe('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?start=90');
    expect(
      embedSrc({ provider: 'youtube', id: 'x"><script>', start: null }),
    ).toBeUndefined();
  });
});

describe('VideoEmbed', () => {
  it('renders a sandboxed player and rejects forged ids', () => {
    const editor = new Editor({
      extensions: [StarterKit, VideoEmbed],
      content: [
        '<div data-video-embed="youtube" data-video-id="dQw4w9WgXcQ"></div>',
        '<div data-video-embed="youtube" data-video-id="../../evil"></div>',
        '<iframe src="https://evil.example/"></iframe>',
      ].join(''),
    });
    const html = editor.getHTML();
    expect(html.match(/<iframe/g)).toHaveLength(1);
    expect(html).toContain(
      'src="https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ"',
    );
    expect(html).toContain('sandbox="allow-scripts');
    expect(html).not.toContain('evil');
    editor.destroy();
  });
});

describe('videoOnlyPaste', () => {
  const text = (value: string) => {
    const data = new DataTransfer();
    data.setData('text/plain', value);
    return data;
  };

  it('embeds a paste that is just one video link', () => {
    expect(videoOnlyPaste(text(' https://youtu.be/dQw4w9WgXcQ\n'))?.id).toBe(
      'dQw4w9WgXcQ',
    );
  });

  it('keeps links inside other text, and other pastes, as they are', () => {
    expect(videoOnlyPaste(text('watch https://youtu.be/dQw4w9WgXcQ'))).toBe(
      undefined,
    );
    expect(videoOnlyPaste(text(''))).toBeUndefined();
    expect(videoOnlyPaste(null)).toBeUndefined();
  });
});

describe('embedSrc start', () => {
  it('drops negative or broken start times', () => {
    expect(
      embedSrc({ provider: 'youtube', id: 'dQw4w9WgXcQ', start: -5 }),
    ).toBe('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ');
  });
});
