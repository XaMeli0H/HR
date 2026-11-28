import { afterEach, describe, expect, it, vi } from 'vitest';
import { FILE_TOO_LARGE_ERROR, MAX_UPLOAD_BYTES, maxUploadMb } from './files';
import { uploadDocument } from './upload';

describe('upload size limit', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('is 20 MB, or 4 MB for a build on Vercel; nothing else', () => {
    expect(maxUploadMb(undefined)).toBe(20);
    expect(maxUploadMb('20')).toBe(20);
    expect(maxUploadMb(' 4 ')).toBe(4);
    expect(maxUploadMb('10')).toBe(20);
    expect(maxUploadMb('999')).toBe(20);
  });

  it('refuses a larger file in the browser, without sending it', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const form = new FormData();
    form.set('file', new File([new Uint8Array(MAX_UPLOAD_BYTES + 1)], 'big.pdf'));
    expect(await uploadDocument(form)).toEqual({ ok: false, error: FILE_TOO_LARGE_ERROR, fieldErrors: { file: FILE_TOO_LARGE_ERROR } });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('shows the size error when the hosting itself refuses the body with a page', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>Request Entity Too Large</html>', { status: 413 })));
    const form = new FormData();
    form.set('file', new File(['x'], 'small.pdf'));
    expect(await uploadDocument(form)).toEqual({ ok: false, error: FILE_TOO_LARGE_ERROR, fieldErrors: { file: FILE_TOO_LARGE_ERROR } });
  });
});
