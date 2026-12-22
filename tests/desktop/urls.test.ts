import { describe, expect, it } from 'vitest';
import { isAppUrl, isSpotifyUri, isWebUrl } from '../../src/main/urls';

describe('enlaces externos', () => {
  it('solo web o URIs de Spotify bien formadas', () => {
    expect(isWebUrl('https://open.spotify.com/x')).toBe(true);
    for (const url of ['file:///etc/passwd', 'spotify:track:abc', 'javascript:alert(1)', 'nada']) expect(isWebUrl(url)).toBe(false);
    expect(isSpotifyUri('spotify:track:4uLU6hMCjMI75M1A2tKUQC')).toBe(true);
    expect(isSpotifyUri(`spotify:search:${encodeURIComponent('Víctor Jara: "A desalambrar"')}`)).toBe(true);
    for (const uri of ['spotify:track:a/../b', 'https://x.y', 'spotify:app:x', null]) expect(isSpotifyUri(uri)).toBe(false);
  });

  it('la ventana solo navega a la propia app', () => {
    const index = '/opt/app/out/renderer/index.html';
    expect(isAppUrl('http://localhost:5173/x', 'http://localhost:5173', index)).toBe(true);
    expect(isAppUrl('http://localhost.evil.com/', 'http://localhost:5173', index)).toBe(false);
    expect(isAppUrl('http://localhost:9999/', 'http://localhost:5173', index)).toBe(false);
    expect(isAppUrl(`file://${index}`, undefined, index)).toBe(true);
    expect(isAppUrl('file:///etc/passwd', undefined, index)).toBe(false);
  });
});
