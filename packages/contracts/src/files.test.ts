import { describe, expect, it } from 'vitest';
import { fileIdFromUrl, fileUrl } from './files.ts';

describe('file URLs', () => {
  const id = '0b7c3a2e-8f6d-4c1a-9e5b-2d4f6a8c0e1f';

  it('round-trips an id', () => {
    expect(fileIdFromUrl(fileUrl(id))).toBe(id);
  });

  it('refuses look-alikes', () => {
    expect(fileIdFromUrl(`${fileUrl(id)}?x`)).toBeUndefined();
    expect(fileIdFromUrl(`${fileUrl(id)}/../x`)).toBeUndefined();
    expect(fileIdFromUrl(`ariadne-file://other/${id}`)).toBeUndefined();
    expect(fileIdFromUrl(`file://files/${id}`)).toBeUndefined();
    expect(fileIdFromUrl('ariadne-file://files/not-an-id')).toBeUndefined();
  });
});
