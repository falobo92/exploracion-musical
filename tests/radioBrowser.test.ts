import { beforeEach, describe, expect, it, vi } from 'vitest';
import { RadioBrowserClient, parseRadioStations, type RadioStation } from '@shared/radioBrowser';
import { claimAudio, currentAudioOwner, releaseAudio } from '@/lib/audioFocus';
import type { LiveAudioElement } from '@/lib/liveRadio';
import { setRadioControllerForTest, useRadio } from '@/stores/radio';

const stationA: RadioStation = {
  id: 'st-1',
  name: 'Radio Sur',
  url: 'https://stream.radiosur.example/live.mp3',
  country: 'Chile',
  countryCode: 'CL',
  tags: ['cumbia', 'chile'],
  codec: 'mp3',
  bitrate: 128,
  votes: 42,
};

const stationHttp: RadioStation = {
  ...stationA,
  id: 'st-http',
  name: 'Radio Insegura',
  url: 'http://stream.insegura.example/live.mp3',
};

const stationB: RadioStation = {
  id: 'st-2',
  name: 'Onda Norte',
  url: 'https://stream.ondanorte.example/live.aac',
  country: 'Colombia',
  countryCode: 'CO',
  tags: ['salsa'],
  codec: 'aac',
  bitrate: 96,
  votes: 18,
};

class FakeLiveAudio implements LiveAudioElement {
  static made: FakeLiveAudio[] = [];
  src = '';
  preload = '';
  paused = true;
  plays: string[] = [];
  private listeners = new Map<string, Array<() => void>>();

  constructor() {
    FakeLiveAudio.made.push(this);
  }

  addEventListener(type: string, listener: () => void) {
    const list = this.listeners.get(type) ?? [];
    list.push(listener);
    this.listeners.set(type, list);
  }

  emit(type: string) {
    for (const listener of this.listeners.get(type) ?? []) listener();
  }

  play(): Promise<void> {
    this.paused = false;
    this.plays.push(this.src);
    return Promise.resolve();
  }

  pause(): void {
    this.paused = true;
  }
}

const settle = () => new Promise((done) => setTimeout(done, 0));

beforeEach(() => {
  FakeLiveAudio.made = [];
  releaseAudio('player');
  releaseAudio('radio');
  setRadioControllerForTest(() => new FakeLiveAudio());
  useRadio.setState({ place: null, failed: false, stations: [], loadingStations: false, active: null, status: 'idle', error: null });
});

describe('parseRadioStations', () => {
  it('acepta solo emisoras HTTPS activas y descarta lastcheckok === 0 o flujos HTTP', () => {
    const parsed = parseRadioStations([
      {
        stationuuid: 'ok-1',
        name: 'Emisora Válida',
        url_resolved: 'https://radio.example/stream.mp3',
        homepage: 'https://radio.example',
        favicon: 'http://radio.example/icon.png',
        country: 'Argentina',
        countrycode: 'ar',
        tags: 'tango, folklore, ',
        codec: 'mp3',
        bitrate: 192.4,
        votes: 120,
        lastcheckok: 1,
        geo_lat: -34.6,
        geo_long: -58.4,
      },
      {
        stationuuid: 'dead-1',
        name: 'Emisora Caída',
        url_resolved: 'https://dead.example/stream.mp3',
        lastcheckok: 0,
      },
      {
        stationuuid: 'http-1',
        name: 'Emisora HTTP',
        url_resolved: 'http://insecure.example/stream.mp3',
        url: 'http://insecure.example/fallback.mp3',
        lastcheckok: 1,
      },
      {
        stationuuid: 'fallback-https',
        name: 'Emisora con url HTTPS',
        url_resolved: 'http://old.example/stream.mp3',
        url: 'https://safe.example/stream.mp3',
        lastcheckok: 1,
      },
    ]);

    expect(parsed).toHaveLength(2);
    expect(parsed[0]).toMatchObject({
      id: 'ok-1',
      name: 'Emisora Válida',
      url: 'https://radio.example/stream.mp3',
      homepage: 'https://radio.example',
      favicon: undefined,
      countryCode: 'AR',
      tags: ['tango', 'folklore'],
      bitrate: 192,
      votes: 120,
      lat: -34.6,
      lng: -58.4,
    });
    expect(parsed[1].id).toBe('fallback-https');
    expect(parsed[1].url).toBe('https://safe.example/stream.mp3');
  });
});

describe('RadioBrowserClient', () => {
  it('hace failover al siguiente servidor ante un error 500 o fallo de red', async () => {
    const calls: string[] = [];
    const fetcher = vi.fn(async (url: string) => {
      calls.push(url);
      if (calls.length === 1) {
        return { ok: false, status: 500, json: async () => ({}) };
      }
      if (calls.length === 2) {
        throw new Error('fallo de red simulado');
      }
      return {
        ok: true,
        status: 200,
        json: async () => [
          {
            stationuuid: 'at-1',
            name: 'Radio Alpina',
            url_resolved: 'https://alpina.example/live.mp3',
            countrycode: 'AT',
            lastcheckok: 1,
          },
        ],
      };
    });

    const client = new RadioBrowserClient(fetcher);
    const stations = await client.stations({ countryCode: 'AT', tag: 'jazz', limit: 5 });

    expect(calls).toHaveLength(3);
    expect(calls[0]).toContain('de1.api.radio-browser.info');
    expect(calls[1]).toContain('de2.api.radio-browser.info');
    expect(calls[2]).toContain('at1.api.radio-browser.info');
    expect(stations).toHaveLength(1);
    expect(stations[0].name).toBe('Radio Alpina');
  });
});

describe('useRadio y exclusión mutua con audioFocus', () => {
  it('reutiliza un solo elemento de audio y detiene la fuente anterior al reproducir radio', async () => {
    const stopPlayer = vi.fn();
    claimAudio('player', stopPlayer);

    useRadio.getState().play(stationA);
    await settle();

    expect(stopPlayer).toHaveBeenCalledTimes(1);
    expect(currentAudioOwner()).toBe('radio');
    expect(FakeLiveAudio.made).toHaveLength(1);
    expect(useRadio.getState().active?.id).toBe('st-1');
    expect(useRadio.getState().status).toBe('playing');

    useRadio.getState().play(stationB);
    await settle();

    expect(FakeLiveAudio.made).toHaveLength(1);
    expect(FakeLiveAudio.made[0].plays).toEqual([stationA.url, stationB.url]);
    expect(useRadio.getState().active?.id).toBe('st-2');
  });

  it('se detiene automáticamente cuando otra fuente reclama audioFocus', async () => {
    useRadio.getState().play(stationA);
    await settle();
    expect(useRadio.getState().status).toBe('playing');

    claimAudio('player', () => undefined);

    expect(FakeLiveAudio.made[0].paused).toBe(true);
    expect(useRadio.getState().active).toBeNull();
    expect(useRadio.getState().status).toBe('idle');
    expect(currentAudioOwner()).toBe('player');
  });

  it('rechaza reproducir emisoras sin HTTPS e informa el error en español', () => {
    useRadio.getState().play(stationHttp);
    expect(useRadio.getState().status).toBe('error');
    expect(useRadio.getState().error).toMatch(/HTTPS/);
    expect(currentAudioOwner()).toBeNull();
  });

  it('al pausar conserva la emisora y al volver la sintoniza de nuevo', async () => {
    useRadio.getState().play(stationA);
    await settle();

    useRadio.getState().toggle();
    expect(useRadio.getState().status).toBe('paused');
    expect(useRadio.getState().active?.id).toBe(stationA.id);
    expect(currentAudioOwner()).toBeNull();

    useRadio.getState().toggle();
    await settle();
    expect(useRadio.getState().status).toBe('playing');
    expect(FakeLiveAudio.made[0].plays).toHaveLength(2);

    useRadio.getState().stop();
    expect(useRadio.getState().status).toBe('idle');
    expect(currentAudioOwner()).toBeNull();
  });
});
