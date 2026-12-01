import { describe, expect, it, vi } from 'vitest';
import {
  isValidDicomWebBaseUrl,
  loadRuntimeConfig,
  resolveDefaultBaseUrl,
  resolveLaunchBaseUrl,
  type RuntimeConfig,
} from './runtimeConfig';

function stubFetch(body: unknown, ok = true) {
  return vi.fn().mockResolvedValue({
    ok,
    json: async () => body,
  }) as unknown as typeof fetch;
}

function failingFetch() {
  return vi.fn().mockRejectedValue(new Error('network down')) as unknown as typeof fetch;
}

describe('loadRuntimeConfig', () => {
  it('returns the configured base URL and allow-list', async () => {
    const fetchImpl = stubFetch({
      dicomwebBaseUrl: 'http://127.0.0.1:8043',
      launchOriginAllowList: ['https://viara.example.org'],
      viewerMode: 'patient',
    });
    const cfg = await loadRuntimeConfig(fetchImpl);
    expect(cfg.dicomwebBaseUrl).toBe('http://127.0.0.1:8043');
    expect(cfg.launchOriginAllowList).toEqual(['https://viara.example.org']);
    expect(cfg.viewerMode).toBe('patient');
    expect(fetchImpl).toHaveBeenCalledWith('config.json');
  });

  it('keeps a valid viewerMode and drops an invalid one', async () => {
    const cfg = await loadRuntimeConfig(stubFetch({ viewerMode: 'desktop' }));
    expect(cfg.viewerMode).toBe('desktop');
    expect(await loadRuntimeConfig(stubFetch({ viewerMode: 'kiosk' }))).toEqual({});
    expect(await loadRuntimeConfig(stubFetch({ viewerMode: 42 }))).toEqual({});
    expect(await loadRuntimeConfig(stubFetch({ viewerMode: '  Patient ' }))).toEqual({
      viewerMode: 'patient',
    });
  });

  it('ignores an empty base URL and an empty allow-list', async () => {
    const cfg = await loadRuntimeConfig(
      stubFetch({ dicomwebBaseUrl: '   ', launchOriginAllowList: [] }),
    );
    expect(cfg).toEqual({});
  });

  it('drops non-string values instead of trusting them', async () => {
    const cfg = await loadRuntimeConfig(
      stubFetch({
        dicomwebBaseUrl: 8043,
        launchOriginAllowList: ['https://ok.example.org', 42, ''],
      }),
    );
    expect(cfg.dicomwebBaseUrl).toBeUndefined();
    expect(cfg.launchOriginAllowList).toEqual(['https://ok.example.org']);
  });

  it('returns {} on a non-OK response (e.g. config.json missing)', async () => {
    const cfg = await loadRuntimeConfig(stubFetch(null, false));
    expect(cfg).toEqual({});
  });

  it('returns {} on a non-object body', async () => {
    expect(await loadRuntimeConfig(stubFetch([1, 2, 3]))).toEqual({});
    expect(await loadRuntimeConfig(stubFetch('not json'))).toEqual({});
    expect(await loadRuntimeConfig(stubFetch(null))).toEqual({});
  });

  it('returns {} when fetch itself fails — never throws', async () => {
    await expect(loadRuntimeConfig(failingFetch())).resolves.toEqual({});
  });
});

describe('resolveDefaultBaseUrl', () => {
  it('prefers an already-stored base URL over config.json', () => {
    const config: RuntimeConfig = { dicomwebBaseUrl: 'http://127.0.0.1:8043' };
    expect(resolveDefaultBaseUrl('http://127.0.0.1:8042/dicom-web', config)).toBe(
      'http://127.0.0.1:8042/dicom-web',
    );
  });

  it('falls back to config.json when nothing is stored', () => {
    const config: RuntimeConfig = { dicomwebBaseUrl: 'http://127.0.0.1:8043' };
    expect(resolveDefaultBaseUrl(null, config)).toBe('http://127.0.0.1:8043');
    expect(resolveDefaultBaseUrl('', config)).toBe('http://127.0.0.1:8043');
    expect(resolveDefaultBaseUrl('   ', config)).toBe('http://127.0.0.1:8043');
  });

  it('returns null when neither a stored value nor config exists', () => {
    expect(resolveDefaultBaseUrl(null, {})).toBeNull();
    expect(resolveDefaultBaseUrl(undefined, {})).toBeNull();
  });
});

describe('Wave 1 — A6-01 launch-origin resolution', () => {
  it('isValidDicomWebBaseUrl accepts http(s) URLs with a host', () => {
    expect(isValidDicomWebBaseUrl('http://127.0.0.1:8044/dicom-web')).toBe(true);
    expect(isValidDicomWebBaseUrl('https://pacs.example.org/dicom-web')).toBe(true);
    expect(isValidDicomWebBaseUrl('  https://pacs.example.org/dicom-web  ')).toBe(true);
  });

  it('isValidDicomWebBaseUrl rejects non-gateway values', () => {
    expect(isValidDicomWebBaseUrl('')).toBe(false);
    expect(isValidDicomWebBaseUrl(null)).toBe(false);
    expect(isValidDicomWebBaseUrl(undefined)).toBe(false);
    expect(isValidDicomWebBaseUrl('/dicom-web')).toBe(false);
    expect(isValidDicomWebBaseUrl('javascript:alert(1)')).toBe(false);
    expect(isValidDicomWebBaseUrl('file:///etc/passwd')).toBe(false);
    expect(isValidDicomWebBaseUrl('https://')).toBe(false);
    expect(isValidDicomWebBaseUrl('not a url')).toBe(false);
  });

  it('resolveLaunchBaseUrl returns the configured gateway origin only', () => {
    expect(resolveLaunchBaseUrl({ dicomwebBaseUrl: 'http://127.0.0.1:8044/dicom-web' })).toBe(
      'http://127.0.0.1:8044/dicom-web',
    );
    expect(resolveLaunchBaseUrl({})).toBeNull();
    expect(resolveLaunchBaseUrl({ dicomwebBaseUrl: 'javascript:alert(1)' })).toBeNull();
    expect(resolveLaunchBaseUrl({ dicomwebBaseUrl: '' })).toBeNull();
  });

  it('resolveDefaultBaseUrl ignores an invalid stored value and falls back to config', () => {
    const config: RuntimeConfig = { dicomwebBaseUrl: 'http://127.0.0.1:8043' };
    expect(resolveDefaultBaseUrl('javascript:alert(1)', config)).toBe('http://127.0.0.1:8043');
    expect(resolveDefaultBaseUrl('/relative/path', config)).toBe('http://127.0.0.1:8043');
    expect(resolveDefaultBaseUrl('https://evil.example.org/dicom-web', config)).toBe(
      'https://evil.example.org/dicom-web',
    );
  });

  it('resolveDefaultBaseUrl returns null when both stored and config are invalid', () => {
    expect(resolveDefaultBaseUrl('javascript:alert(1)', {})).toBeNull();
    expect(resolveDefaultBaseUrl(null, { dicomwebBaseUrl: 'file:///x' })).toBeNull();
  });
});
