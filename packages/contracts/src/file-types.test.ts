import { describe, expect, it } from 'vitest';
import { fileKind, sizeLabel, sniffFileType } from './file-types.ts';

const bytes = (...parts: (string | number[])[]) =>
  Uint8Array.from(
    parts.flatMap((part) =>
      typeof part === 'string' ? [...part].map((c) => c.charCodeAt(0)) : part,
    ),
  );

describe('sniffFileType', () => {
  it('reads PDFs, sound and video by their first bytes', () => {
    expect(sniffFileType(bytes('%PDF-1.7'))).toBe('application/pdf');
    expect(sniffFileType(bytes('ID3', [4, 0]))).toBe('audio/mpeg');
    expect(sniffFileType(bytes([0xff, 0xfb, 0x90, 0x64]))).toBe('audio/mpeg');
    expect(sniffFileType(bytes([0xff, 0xf1, 0x50, 0x80]))).toBe('audio/aac');
    expect(sniffFileType(bytes([0, 0, 0, 32], 'ftypM4A ', [0]))).toBe(
      'audio/mp4',
    );
    expect(sniffFileType(bytes([0, 0, 0, 32], 'ftypisom', [0]))).toBe(
      'video/mp4',
    );
    expect(sniffFileType(bytes('RIFF', [1, 2, 3, 4], 'WAVEfmt '))).toBe(
      'audio/wav',
    );
    expect(sniffFileType(bytes('OggS', [0]))).toBe('audio/ogg');
    expect(sniffFileType(bytes('fLaC', [0]))).toBe('audio/flac');
    expect(sniffFileType(bytes([0x1a, 0x45, 0xdf, 0xa3, 1]))).toBe(
      'video/webm',
    );
    expect(sniffFileType(bytes([0x89], 'PNG\r\n', [0x1a, 0x0a]))).toBe(
      'image/png',
    );
  });

  it('keeps HEIC, AVIF and QuickTime out of the video player', () => {
    for (const brand of ['heic', 'avif', 'mif1', 'qt  ', '3gp4']) {
      expect(sniffFileType(bytes([0, 0, 0, 24], `ftyp${brand}`))).toBe(
        'application/octet-stream',
      );
    }
  });

  it('keeps anything else unknown, whatever it claims to be', () => {
    expect(sniffFileType(bytes('PK', [3, 4]))).toBe('application/octet-stream');
    expect(sniffFileType(bytes('<html><script>'))).toBe(
      'application/octet-stream',
    );
    expect(sniffFileType(bytes('<svg onload=alert(1)>'))).toBe(
      'application/octet-stream',
    );
    // A JPEG's second byte is not an MPEG audio frame.
    expect(sniffFileType(bytes([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
    expect(sniffFileType(new Uint8Array())).toBe('application/octet-stream');
  });
});

describe('fileKind', () => {
  it('says how a page shows each stored type', () => {
    expect(fileKind('image/webp')).toBe('image');
    expect(fileKind('application/pdf')).toBe('pdf');
    expect(fileKind('audio/mpeg')).toBe('audio');
    expect(fileKind('video/webm')).toBe('video');
    expect(fileKind('application/octet-stream')).toBe('other');
    // Types the host never stores show as a card, not a player.
    expect(fileKind('audio/x-made-up')).toBe('other');
    expect(fileKind('text/html')).toBe('other');
    expect(fileKind(42)).toBe('other');
  });
});

describe('sizeLabel', () => {
  it('rounds sizes to calm steps', () => {
    expect(sizeLabel(300)).toBe('1 KB');
    expect(sizeLabel(2.44 * 1024 * 1024)).toBe('2.4 MB');
    expect(sizeLabel(312 * 1024 * 1024)).toBe('312 MB');
    expect(sizeLabel(1.25 * 1024 * 1024 * 1024)).toBe('1.3 GB');
  });
});
