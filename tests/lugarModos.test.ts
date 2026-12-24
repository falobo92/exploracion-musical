import { beforeEach, describe, expect, it } from 'vitest';
import type { Track } from '@shared/types';
import type { AtlasBridge } from '@shared/bridge';
import { bestRecording, twinRecording } from '@shared/trackMatch';
import { resolveOnYouTube } from '@/lib/discovery';
import { useUi } from '@/stores/ui';

const track = (title: string, artist: string, durationSec?: number): Track => ({ id: `yt:${title}`, videoId: title, title, artist, kind: 'song', durationSec }) as Track;

describe('la misma grabación con el artista escrito de otra forma', () => {
  it('reconoce otro alfabeto', () => {
    expect(bestRecording([track('Группа крови', 'Кино')], 'Kino', 'Группа крови')).not.toBeNull();
  });

  it('con un nombre en común basta la duración; sin ella, no', () => {
    const found = [track('Следи за собой', 'Кино', 270)];
    expect(twinRecording(found, 'Viktor Tsoi & Kino', 'Следи за собой', 271)).not.toBeNull();
    expect(twinRecording(found, 'Viktor Tsoi & Kino', 'Следи за собой', 190)).toBeNull();
    expect(twinRecording(found, 'Viktor Tsoi & Kino', 'Следи за собой', undefined)).toBeNull();
  });

  it('nunca da la versión de otro artista, aunque dure lo mismo', () => {
    expect(twinRecording([track('Summertime', 'Ella Fitzgerald', 200)], 'Angélique Kidjo', 'Summertime', 201)).toBeNull();
    expect(twinRecording([track('Amazing Grace', 'Aretha Franklin', 200)], 'Ladysmith Black Mambazo', 'Amazing Grace', 200)).toBeNull();
  });

  it('acepta otra transcripción o un alfabeto que no sabemos leer', () => {
    expect(twinRecording([track('Ere Mela Mela', 'Mahmud Ahmed', 300)], 'Mahmoud Ahmed', 'Ere Mela Mela', 300)).not.toBeNull();
    expect(twinRecording([track('Plastic Love', '竹内まりや', 292)], 'Mariya Takeuchi', 'Plastic Love', 292)).not.toBeNull();
  });

  it('antes que otra forma del nombre, el vídeo del propio artista', async () => {
    const search = async (_q: string, { kinds }: { kinds: string[] }) => (kinds[0] === 'song' ? [track('Ere Mela Mela', 'Mahmud Ahmed', 300)] : [{ ...track('Ere Mela Mela', 'Mahmoud Ahmed', 310), id: 'yt:suyo', kind: 'video' }]);
    const bridge = { ytm: { search } } as unknown as AtlasBridge;
    expect((await resolveOnYouTube(bridge, 'Mahmoud Ahmed', 'Ere Mela Mela', undefined, {}, 300))?.id).toBe('yt:suyo');
  });
});

describe('avisos', () => {
  beforeEach(() => useUi.setState({ toasts: [] }));
  it('el mismo no se repite en pantalla', () => {
    const { toast } = useUi.getState();
    toast('No encontré «X»', 'error');
    toast('No encontré «X»', 'error');
    toast('Otra cosa', 'error');
    expect(useUi.getState().toasts.map((t) => t.message)).toEqual(['No encontré «X»', 'Otra cosa']);
  });
});
