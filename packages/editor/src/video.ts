import { Node } from '@tiptap/core';

/** A video a page can play inline. */
export interface VideoRef {
  provider: 'youtube' | 'vimeo';
  id: string;
  /** Where to start, in seconds. */
  start: number | null;
}

const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/;
const VIMEO_ID = /^\d{1,12}$/;

/** Seconds from a YouTube `t`/`start` value such as `90`, `90s` or `1m30s`. */
function parseStart(value: string | null): number | null {
  if (!value) return null;
  const match = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/.exec(value);
  if (!match) return null;
  const [, h = '0', m = '0', s = '0'] = match;
  const seconds = Number(h) * 3600 + Number(m) * 60 + Number(s);
  return seconds > 0 ? seconds : null;
}

/** The video a pasted URL points at, or undefined if it is not one we embed. */
export function parseVideoUrl(text: string): VideoRef | undefined {
  let url: URL;
  try {
    url = new URL(text.trim());
  } catch {
    return undefined;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return undefined;
  const host = url.hostname.replace(/^(www|m|music)\./, '');
  const path = url.pathname.split('/').filter(Boolean);
  let id: string | undefined;
  if (host === 'youtu.be') {
    id = path[0];
  } else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    if (path[0] === 'watch') id = url.searchParams.get('v') ?? undefined;
    else if (['embed', 'shorts', 'live', 'v'].includes(path[0] ?? '')) {
      id = path[1];
    }
  } else if (host === 'vimeo.com' && path.length === 1) {
    return VIMEO_ID.test(path[0]!)
      ? { provider: 'vimeo', id: path[0]!, start: null }
      : undefined;
  } else if (host === 'player.vimeo.com' && path[0] === 'video') {
    return VIMEO_ID.test(path[1] ?? '')
      ? { provider: 'vimeo', id: path[1]!, start: null }
      : undefined;
  }
  if (!id || !YOUTUBE_ID.test(id)) return undefined;
  return {
    provider: 'youtube',
    id,
    start: parseStart(
      url.searchParams.get('t') ?? url.searchParams.get('start'),
    ),
  };
}

/** The player URL for a video. Built from checked parts only. */
export function embedSrc(video: VideoRef): string | undefined {
  if (video.provider === 'youtube' && YOUTUBE_ID.test(video.id)) {
    const seconds = Math.floor(Number(video.start) || 0);
    const start = seconds > 0 ? `?start=${seconds}` : '';
    return `https://www.youtube-nocookie.com/embed/${video.id}${start}`;
  }
  if (video.provider === 'vimeo' && VIMEO_ID.test(video.id)) {
    return `https://player.vimeo.com/video/${video.id}`;
  }
  return undefined;
}

/** The page link for a video, for opening it outside the app. */
export function watchUrl(video: VideoRef): string {
  return video.provider === 'youtube'
    ? `https://www.youtube.com/watch?v=${video.id}`
    : `https://vimeo.com/${video.id}`;
}

function asVideo(attrs: Record<string, unknown>): VideoRef {
  return {
    provider: attrs.provider === 'vimeo' ? 'vimeo' : 'youtube',
    id: typeof attrs.videoId === 'string' ? attrs.videoId : '',
    start: typeof attrs.start === 'number' ? attrs.start : null,
  };
}

/** An inline video player for YouTube and Vimeo links. */
export const VideoEmbed = Node.create({
  name: 'videoEmbed',
  group: 'block',
  atom: true,

  addAttributes() {
    return {
      provider: { default: 'youtube' },
      videoId: { default: '' },
      start: { default: null },
    };
  },

  parseHTML() {
    return [
      {
        tag: 'div[data-video-embed]',
        getAttrs: (element) => {
          const video: VideoRef = {
            provider:
              element.getAttribute('data-video-embed') === 'vimeo'
                ? 'vimeo'
                : 'youtube',
            id: element.getAttribute('data-video-id') ?? '',
            start: Number(element.getAttribute('data-video-start')) || null,
          };
          return embedSrc(video)
            ? {
                provider: video.provider,
                videoId: video.id,
                start: video.start,
              }
            : false;
        },
      },
    ];
  },

  renderHTML({ node }) {
    const video = asVideo(node.attrs);
    const src = embedSrc(video);
    const wrapper = {
      class: 'video-embed',
      'data-video-embed': video.provider,
      'data-video-id': video.id,
      ...(video.start ? { 'data-video-start': String(video.start) } : {}),
    };
    if (!src) return ['div', wrapper];
    return [
      'div',
      wrapper,
      [
        'iframe',
        {
          src,
          title: video.provider === 'youtube' ? 'YouTube video' : 'Vimeo video',
          allow: 'encrypted-media; picture-in-picture; fullscreen',
          allowfullscreen: 'true',
          loading: 'lazy',
          referrerpolicy: 'strict-origin-when-cross-origin',
          sandbox:
            'allow-scripts allow-same-origin allow-presentation allow-popups allow-popups-to-escape-sandbox',
        },
      ],
    ];
  },
});
