import { describe, expect, it } from 'vitest';
import { isPlayerUrl, isVideoSiteUrl, isWebUrl } from './web-links.ts';

describe('isWebUrl', () => {
  it('accepts http and https links', () => {
    expect(isWebUrl('https://example.com/a')).toBe(true);
    expect(isWebUrl('http://example.com')).toBe(true);
  });

  it('refuses other schemes and text that is not a URL', () => {
    expect(isWebUrl('file:///etc/passwd')).toBe(false);
    expect(isWebUrl('javascript:alert(1)')).toBe(false);
    expect(isWebUrl('not a link')).toBe(false);
  });
});

describe('isVideoSiteUrl', () => {
  it('accepts pages on YouTube and Vimeo over https', () => {
    expect(isVideoSiteUrl('https://www.youtube.com/watch?v=x')).toBe(true);
    expect(isVideoSiteUrl('https://youtu.be/x')).toBe(true);
    expect(isVideoSiteUrl('https://vimeo.com/1')).toBe(true);
  });

  it('refuses plain http, look-alike hosts and other sites', () => {
    expect(isVideoSiteUrl('http://www.youtube.com/watch?v=x')).toBe(false);
    expect(isVideoSiteUrl('https://youtube.com.evil.test/')).toBe(false);
    expect(isVideoSiteUrl('https://example.com/')).toBe(false);
    expect(isVideoSiteUrl('')).toBe(false);
  });
});

describe('isPlayerUrl', () => {
  it('accepts the embedded players only', () => {
    expect(isPlayerUrl('https://www.youtube-nocookie.com/embed/x')).toBe(true);
    expect(isPlayerUrl('https://player.vimeo.com/video/1')).toBe(true);
    expect(isPlayerUrl('https://www.youtube.com/embed/x')).toBe(false);
    expect(isPlayerUrl('http://player.vimeo.com/video/1')).toBe(false);
    expect(isPlayerUrl('nonsense')).toBe(false);
  });
});
