import { describe, expect, it, vi } from 'vitest';
import { wikipediaSummary } from '@shared/wikipedia';
import { EMPTY_CRITERIA } from '@/lib/discovery';
import { interpret } from '@/lib/interpret';

vi.mock('@/platform/bridge', () => ({
  bridge: {},
  errorMessage: (e: Error) => e.message,
}));

const { wikiTopics } = await import('@/lib/exploreRun');

const jsonRes = (body: unknown) =>
  new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });

describe('Wikipedia: búsqueda estricta y relevante', () => {
  it('artista con nombre común: rechaza objetos/astros y elige la banda real', async () => {
    const urls: string[] = [];
    const fetchFn = async (url: string) => {
      urls.push(url);
      return jsonRes({
        query: {
          pages: [
            {
              title: 'Candelabro',
              description: 'utensilio de iluminación',
              extract: 'Un candelabro es un soporte con varios brazos para sostener velas utilizado históricamente en salones.',
            },
            {
              title: 'Candelabro (banda)',
              description: 'banda de rock chilena',
              extract: 'Candelabro es una banda chilena de rock alternativo formada en Santiago en 2021, parte de la escena independiente.',
            },
          ],
        },
      });
    };

    const hit = await wikipediaSummary(fetchFn, 'Candelabro', { kind: 'artist', hint: 'Chile' });
    expect(hit).not.toBeNull();
    expect(hit!.title).toBe('Candelabro (banda)');
    expect(hit!.extract).toContain('banda chilena de rock alternativo');
    expect(urls).toHaveLength(1);
  });

  it('artista que solo existe como objeto/estrella devuelve null y no muestra cualquier cosa', async () => {
    const fetchFn = async () =>
      jsonRes({
        query: {
          pages: [
            {
              title: 'Sol',
              description: 'estrella del sistema solar',
              extract: 'El Sol es una estrella de tipo G de la secuencia principal que se encuentra en el centro del sistema solar.',
            },
            { title: 'Sol (banda)', missing: true },
          ],
        },
      });

    expect(await wikipediaSummary(fetchFn, 'Sol', { kind: 'artist' })).toBeNull();
  });

  it('desempata homónimos musicales usando el país (hint)', async () => {
    const fetchFn = async () =>
      jsonRes({
        query: {
          pages: [
            {
              title: 'Tryo (banda francesa)',
              description: 'grupo de reggae francés',
              extract: 'Tryo es un grupo musical francés de reggae y chanson acústica formado en 1995 en Francia.',
            },
            {
              title: 'Tryo (banda chilena)',
              description: 'banda de rock progresivo de Chile',
              extract: 'Tryo es una banda chilena de rock progresivo y jazz fusión formada en Viña del Mar en 1987.',
            },
          ],
        },
      });

    const hit = await wikipediaSummary(fetchFn, 'Tryo', { kind: 'artist', hint: 'Chile' });
    expect(hit?.title).toBe('Tryo (banda chilena)');
  });

  it('descarta páginas de desambiguación por pageprops o por texto', async () => {
    const byProp = async () =>
      jsonRes({
        query: {
          pages: [
            {
              title: 'Los Tres',
              pageprops: { disambiguation: '' },
              extract: 'Los Tres es una banda de rock chilena y también una obra literaria.',
            },
          ],
        },
      });
    const byText = async () =>
      jsonRes({
        query: {
          pages: [
            {
              title: 'Cumbia',
              extract: 'El término cumbia puede referirse a distintos géneros musicales de América Latina o lugares geográficos.',
            },
          ],
        },
      });

    expect(await wikipediaSummary(byProp, 'Los Tres', { kind: 'artist' })).toBeNull();
    expect(await wikipediaSummary(byText, 'Cumbia', { kind: 'music' })).toBeNull();
  });

  it('país: resuelve «Música de Chile» en 1 llamada y devuelve null si no existe artículo musical del país', async () => {
    let calls = 0;
    const hitFn = async () => {
      calls++;
      return jsonRes({
        query: {
          pages: [
            {
              title: 'Música de Chile',
              description: 'tradición musical chilena',
              extract: 'La música de Chile abarca estilos folclóricos como la cueca, la tonada, la nueva canción chilena y diversas escenas contemporáneas.',
            },
          ],
        },
      });
    };
    const hit = await wikipediaSummary(hitFn, 'Chile', { kind: 'country' });
    expect(hit?.title).toBe('Música de Chile');
    expect(calls).toBe(1);

    const missFn = async () =>
      jsonRes({
        query: {
          pages: [
            {
              title: 'Tuvalu',
              description: 'país insular de Oceanía',
              extract: 'Tuvalu es un país insular perteneciente a la región de Polinesia, situado en el océano Pacífico.',
            },
            {
              title: 'Anexo:Himnos nacionales',
              description: 'lista de himnos',
              extract: 'Este anexo lista los himnos nacionales oficiales reconocidos por cada Estado soberano.',
            },
          ],
        },
      });
    expect(await wikipediaSummary(missFn, 'Tuvalu', { kind: 'country' })).toBeNull();

    // Contiene «música» y «Brasil», pero es una asociación de discográficas.
    const industry = async () =>
      jsonRes({ query: { pages: [{ title: 'Pro-Música Brasil', extract: 'Pro-Música Brasil es un cuerpo representativo oficial de las discográficas en el mercado musical brasileño.' }] } });
    expect(await wikipediaSummary(industry, 'Brasil', { kind: 'country' })).toBeNull();

    const peru = async () =>
      jsonRes({ query: { pages: [{ title: 'Música del Perú', extract: 'El desarrollo de la música peruana está vinculado con la historia del país.Sus raíces son andinas, costeñas y amazónicas.' }] } });
    const andes = await wikipediaSummary(peru, 'Perú', { kind: 'country' });
    expect(andes?.title).toBe('Música del Perú');
    expect(andes?.extract).toContain('país. Sus raíces');
  });

  it('tema musical e instrumento rechazan artículos no musicales y aceptan los pertinentes', async () => {
    const offTopicFn = async () =>
      jsonRes({
        query: {
          pages: [
            {
              title: 'Aseo urbano',
              description: 'servicio público',
              extract: 'El aseo urbano comprende la recolección de residuos sólidos domiciliarios y la limpieza de calles.',
            },
          ],
        },
      });
    expect(await wikipediaSummary(offTopicFn, 'aseo', { kind: 'music' })).toBeNull();

    const instFn = async () =>
      jsonRes({
        query: {
          pages: [
            {
              title: 'Zampoña',
              description: 'instrumento musical de viento andino',
              extract: 'La zampoña es un instrumento musical aerófono compuesto por una serie de tubos de caña atados en hilera, tradicional de los Andes.',
            },
          ],
        },
      });
    const inst = await wikipediaSummary(instFn, 'zampoña', { kind: 'instrument' });
    expect(inst?.title).toBe('Zampoña');
  });

  it('un artículo de otro subgénero o de otra escena no sirve', async () => {
    const page = (title: string) => ({ title, description: 'género musical', extract: `${title} es un género musical con una larga historia de bandas y discos reconocidos.` });
    const only = (...titles: string[]) => async (url: string) =>
      jsonRes({ query: { pages: url.includes('generator=search') ? titles.map(page) : [{ title: 'x', missing: true }] } });
    expect(await wikipediaSummary(only('Cumbia mexicana', 'Cumbia'), 'cumbia villera', { kind: 'music' })).toBeNull();
    expect(await wikipediaSummary(only('Hardcore punk', 'Punk'), 'punk escocés', { kind: 'music', hint: 'Escocia' })).toBeNull();
    expect((await wikipediaSummary(only('Rock de Argentina', 'Rock de Chile'), 'rock chileno', { kind: 'music', hint: 'Chile' }))?.title).toBe('Rock de Chile');
  });

  it('una redirección de Wikipedia vale aunque el título sea otro', async () => {
    const fetchFn = async (url: string) =>
      jsonRes({ query: { pages: url.includes('titles=') ? [{ title: 'Hip hop japonés', description: 'género musical', extract: 'El hip hop japonés es la escena de rap de Japón, nacida en Tokio en los años ochenta alrededor de Harajuku.' }] : [] } });
    expect((await wikipediaSummary(fetchFn, 'rap japonés', { kind: 'music', hint: 'Japón' }))?.title).toBe('Hip hop japonés');
  });

  it('wikiTopics va de lo preciso a lo general y omite frases sin tema enciclopédico', () => {
    const topics = (text: string, extra = {}) => wikiTopics({ ...EMPTY_CRITERIA, text, ...extra }, text ? interpret(text) : null);
    expect(topics('música para hacer aseo')).toEqual([]);
    expect(topics('canciones que conoces sin saberlo')).toEqual([]);
    expect(topics('', { countryCode: 'CL', scene: 'Post-punk chileno' })[0]).toEqual({ topic: 'Post-punk chileno', kind: 'music', hint: 'Chile' });
    expect(topics('', { countryCode: 'JP', scene: 'City pop' })[0]).toEqual({ topic: 'City pop Japón', kind: 'music', hint: 'Japón' });
    expect(topics('Mauricio Redolés')).toEqual([{ topic: 'Mauricio Redolés', kind: 'artist' }]);
    // «punk» es un estilo, pero la frase es un nombre: nunca el artículo del punk.
    expect(topics('Daft Punk')).toEqual([{ topic: 'Daft Punk', kind: 'music' }, { topic: 'Daft Punk', kind: 'artist' }]);
    expect(topics('punk escocés').at(-1)).toEqual({ topic: 'Escocia', kind: 'country' });
  });
});
