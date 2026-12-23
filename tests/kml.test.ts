import { describe, expect, it } from 'vitest';
import type { Track } from '@shared/types';
import { EXPORT_MIME, exportFilename, exportTracks } from '@/lib/export';
import { toVec, type Vec } from '@/lib/sphere';

const tracks: Track[] = [
  { id: 'a', title: 'Ritmo <de> "fuego" & sal\u0007\u0000', artist: 'Los O\u2019Hara\u000b', videoId: 'abc', year: '1975' },
  { id: 'b', title: 'Sin lugar', artist: 'Nadie' },
  { id: 'c', title: 'Segunda', artist: 'B', year: '1980', estimatedYear: true },
];
const places: Record<string, Vec> = { a: toVec(-15.3875, 28.3228), c: toVec(-12.0464, -77.0428) };
const kml = (list = tracks) => exportTracks(list, 'Viaje & más', 'kml', () => undefined, undefined, (t) => places[t.id]);

describe('mapa del viaje (KML)', () => {
  it('escapa el texto y quita los caracteres que XML no admite', () => {
    const out = kml();
    expect(out).toContain('<name>Ritmo &lt;de&gt; &quot;fuego&quot; &amp; sal</name>');
    expect(out).toContain('<name>Viaje &amp; más</name>');
    expect(out).not.toMatch(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/);
  });

  it('pone longitud antes que latitud, con cuatro decimales, y el recorrido en el orden de la lista', () => {
    const out = kml();
    expect(out).toContain('<Point><coordinates>28.3228,-15.3875</coordinates></Point>');
    expect(out).toContain('<LineString><tessellate>1</tessellate><coordinates>28.3228,-15.3875 -77.0428,-12.0464</coordinates></LineString>');
    expect(out.indexOf('Ritmo')).toBeLessThan(out.indexOf('Segunda'));
    expect(out).toContain('Los O’Hara, 1975\nhttps://music.youtube.com/watch?v=abc');
    expect(out).toContain('B, 1980 (estimado)');
  });

  it('no inventa un lugar: lo que no lo tiene se cuenta en la descripción', () => {
    const out = kml();
    expect(out).not.toContain('<name>Sin lugar</name>');
    expect(out).toContain('3 canciones. 1 sin lugar conocido: no aparece en el mapa');
    expect(out.match(/<Point>/g)).toHaveLength(2);
  });

  it('con un solo lugar no dibuja recorrido', () => {
    expect(kml([tracks[0]])).not.toContain('<LineString>');
  });

  it('se guarda como .kml con su tipo', () => {
    expect(exportFilename('Viaje: 1975 / Perú', 'kml')).toBe('viaje-1975-perú.kml');
    expect(EXPORT_MIME.kml).toBe('application/vnd.google-earth.kml+xml');
  });
});
