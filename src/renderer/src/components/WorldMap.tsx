import { useEffect, useMemo, useRef } from 'react';
import L from 'leaflet';
import { GeoJSON, MapContainer, Marker, Pane, useMap, ZoomControl } from 'react-leaflet';
import { feature } from 'topojson-client';
import type { Feature, FeatureCollection, Geometry, MultiLineString, Position } from 'geojson';
import type { GeometryCollection, Topology } from 'topojson-specification';
import world from 'world-atlas/countries-50m.json';
import { SCENES } from '@/data/scenes';
import { countryByCode, countryByName, countryByNumeric, continentInfo, type ContinentCode } from '@/data/countries';
import { cx } from '@/lib/cx';

/* Geometría: países del atlas mundial (sin Antártida, que en Mercator lo ocupa todo). */
type CountryFeature = Feature<Geometry, { name: string; code?: string }>;

const NAME_FIXES: Record<string, string> = { Somaliland: 'SO', 'N. Cyprus': 'CY', Kosovo: 'XK', 'Indian Ocean Ter.': 'AU', 'Siachen Glacier': 'IN' };

/**
 * Anillos que cruzan el antimeridiano (Rusia, Fiji): sin esto, Mercator dibuja una línea
 * horizontal de lado a lado. Desplazamos su parte oeste 360° para que quede contigua.
 */
function unwrapRing(ring: Position[]): Position[] {
  const jumps = ring.some((p, i) => i > 0 && Math.abs(p[0] - ring[i - 1][0]) > 180);
  return jumps ? ring.map(([lng, lat]) => [lng < 0 ? lng + 360 : lng, lat]) : ring;
}

function unwrapGeometry(geometry: Geometry): Geometry {
  if (geometry.type === 'Polygon') return { ...geometry, coordinates: geometry.coordinates.map(unwrapRing) };
  if (geometry.type === 'MultiPolygon') return { ...geometry, coordinates: geometry.coordinates.map((poly) => poly.map(unwrapRing)) };
  return geometry;
}

const COUNTRY_SHAPES: FeatureCollection<Geometry, { name: string; code?: string }> = (() => {
  const topology = world as unknown as Topology<{ countries: GeometryCollection<{ name: string }> }>;
  const fc = feature(topology, topology.objects.countries) as FeatureCollection<Geometry, { name: string }>;
  const features = fc.features
    .filter((f) => f.id !== '010')
    .map((f) => {
      const code = countryByNumeric(f.id as string)?.code ?? NAME_FIXES[f.properties.name] ?? countryByName(f.properties.name)?.code;
      return { ...f, geometry: unwrapGeometry(f.geometry), properties: { name: f.properties.name, code } };
    });
  return { type: 'FeatureCollection', features };
})();

/** Retícula de carta náutica cada 20°. */
const GRATICULE: Feature<MultiLineString> = (() => {
  const lines: number[][][] = [];
  for (let lng = -180; lng <= 180; lng += 20) lines.push(Array.from({ length: 31 }, (_, i) => [lng, -80 + i * (165 / 30)]));
  for (let lat = -60; lat <= 80; lat += 20) lines.push(Array.from({ length: 73 }, (_, i) => [-180 + i * 5, lat]));
  return { type: 'Feature', properties: {}, geometry: { type: 'MultiLineString', coordinates: lines } };
})();

const EQUATOR: Feature<MultiLineString> = {
  type: 'Feature',
  properties: {},
  geometry: { type: 'MultiLineString', coordinates: [Array.from({ length: 73 }, (_, i) => [-180 + i * 5, 0])] },
};

const WORLD_VIEW: L.LatLngBoundsExpression = [
  [-52, -150],
  [70, 165],
];

export interface MapMarker {
  code: string;
  count: number;
}

interface WorldMapProps {
  markers?: MapMarker[];
  passport?: Map<string, number>;
  selected?: string | null;
  onSelect?: (code: string | null) => void;
  playingCode?: string;
  focusCode?: string;
  highlightContinent?: ContinentCode | '';
  /** Vuela al país seleccionado. */
  follow?: boolean;
  className?: string;
  compact?: boolean;
}

function countryStyle(code: string | undefined, opts: { passport?: Map<string, number>; selected?: string | null; continent?: string; max: number }): L.PathOptions {
  const country = countryByCode(code);
  const visits = (code && opts.passport?.get(code)) || 0;
  const inContinent = Boolean(opts.continent && country?.continent === opts.continent);
  const continentColor = inContinent ? continentInfo(country!.continent)!.color : undefined;
  const known = Boolean(code && SCENES[code]);
  if (code && code === opts.selected) {
    return { fillColor: '#ffb547', fillOpacity: 0.22, color: '#ffb547', weight: 1.6, opacity: 1 };
  }
  if (visits > 0) {
    const level = Math.log(1 + visits) / Math.log(1 + Math.max(opts.max, 4));
    return { fillColor: '#0ddff2', fillOpacity: 0.1 + level * 0.38, color: '#0ddff2', weight: 0.9, opacity: 0.55 + level * 0.4 };
  }
  if (continentColor) {
    return { fillColor: continentColor, fillOpacity: 0.09, color: continentColor, weight: 0.8, opacity: 0.6 };
  }
  return { fillColor: '#0ddff2', fillOpacity: known ? 0.035 : 0.015, color: known ? '#2f6d72' : '#20484c', weight: 0.6, opacity: 0.95 };
}

function markerIcon(count: number, state: { active: boolean; playing: boolean }) {
  return L.divIcon({
    className: '',
    iconSize: [26, 26],
    iconAnchor: [13, 13],
    html: `<div class="atlas-marker${state.active ? ' is-active' : ''}${state.playing ? ' is-playing' : ''}" style="width:26px;height:26px"><span class="ring"></span><span class="core">${count > 99 ? '99+' : count}</span></div>`,
  });
}

/** Vuela al país seleccionado y ajusta el tamaño al cambiar el contenedor. */
function MapEffects({ selected, follow }: { selected?: string | null; follow?: boolean }) {
  const map = useMap();
  useEffect(() => {
    const el = map.getContainer();
    // Encuadra el mundo habitado según el tamaño real del contenedor.
    const fit = () => map.fitBounds(WORLD_VIEW, { animate: false, padding: [8, 8] });
    let fitted = false;
    const observer = new ResizeObserver(() => {
      map.invalidateSize({ pan: false });
      if (!fitted && el.clientWidth > 0 && el.clientHeight > 0) {
        fitted = true;
        if (!selected || !follow) fit();
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [map]);
  useEffect(() => {
    if (!follow || !selected) return;
    const country = countryByCode(selected);
    if (country) map.flyTo([country.lat, country.lng], Math.max(map.getZoom(), 3.25), { duration: 1.1 });
  }, [map, selected, follow]);
  return null;
}

/** Lectura de coordenadas bajo el cursor, como en un instrumento. */
function CoordReadout({ target }: { target: React.RefObject<HTMLDivElement | null> }) {
  const map = useMap();
  useEffect(() => {
    const onMove = (e: L.LeafletMouseEvent) => {
      if (!target.current) return;
      const { lat, lng } = e.latlng.wrap();
      target.current.textContent = `${Math.abs(lat).toFixed(2).padStart(5, '0')}°${lat >= 0 ? 'N' : 'S'}  ${Math.abs(lng).toFixed(2).padStart(6, '0')}°${lng >= 0 ? 'E' : 'O'}`;
    };
    map.on('mousemove', onMove);
    return () => {
      map.off('mousemove', onMove);
    };
  }, [map, target]);
  return null;
}

export function WorldMap({ markers = [], passport, selected = null, onSelect, playingCode, focusCode, highlightContinent = '', follow = false, className, compact }: WorldMapProps) {
  const geoRef = useRef<L.GeoJSON | null>(null);
  const readout = useRef<HTMLDivElement>(null);
  const max = useMemo(() => Math.max(0, ...(passport ? [...passport.values()] : [0])), [passport]);
  const latest = useRef({ passport, selected, highlightContinent, max, onSelect, markers });
  latest.current = { passport, selected, highlightContinent, max, onSelect, markers };

  // Leaflet no re-estiliza GeoJSON con props: lo hacemos a mano.
  useEffect(() => {
    geoRef.current?.setStyle((f) => countryStyle((f as CountryFeature).properties.code, { passport, selected, continent: highlightContinent, max }));
  }, [passport, selected, highlightContinent, max]);

  const allMarkers = useMemo(() => {
    const list = [...markers];
    if (playingCode && !list.some((m) => m.code === playingCode)) list.push({ code: playingCode, count: 1 });
    return list.filter((m) => countryByCode(m.code));
  }, [markers, playingCode]);

  return (
    <div className={cx('isolate overflow-hidden', className ?? 'relative')}>
      <MapContainer
        center={[18, 10]}
        zoom={compact ? 1.5 : 2}
        minZoom={1.25}
        maxZoom={7}
        zoomSnap={0.25}
        zoomDelta={0.5}
        wheelPxPerZoomLevel={90}
        maxBounds={[
          [-65, -220],
          [86, 220],
        ]}
        maxBoundsViscosity={0.9}
        worldCopyJump={false}
        attributionControl={false}
        zoomControl={false}
        className="size-full"
      >
        {!compact && <ZoomControl position="bottomright" />}
        <MapEffects selected={selected} follow={follow} />
        <CoordReadout target={readout} />
        <Pane name="graticule" style={{ zIndex: 250 }}>
          <GeoJSON data={GRATICULE} interactive={false} style={{ color: '#93b7b4', opacity: 0.06, weight: 0.8, dashArray: '1 6' }} />
          <GeoJSON data={EQUATOR} interactive={false} style={{ color: '#ffb547', opacity: 0.16, weight: 1, dashArray: '6 6' }} />
        </Pane>
        <Pane name="countries" style={{ zIndex: 300 }} className="atlas-countries-pane">
          <GeoJSON
            ref={geoRef}
            data={COUNTRY_SHAPES}
            style={(f) => countryStyle((f as CountryFeature).properties.code, { passport, selected, continent: highlightContinent, max })}
            onEachFeature={(f, layer) => {
              const { code, name } = (f as CountryFeature).properties;
              const country = countryByCode(code);
              (layer as L.Path).options.className = 'atlas-country';
              layer.bindTooltip(
                () => {
                  const now = latest.current;
                  const visits = (code && now.passport?.get(code)) || 0;
                  const results = now.markers.find((m) => m.code === code)?.count ?? 0;
                  const scenes = code ? SCENES[code]?.length ?? 0 : 0;
                  const lines = [
                    `<div style="font-weight:600;font-size:13px">${country?.flag ?? ''} ${country?.name ?? name}</div>`,
                    `<div style="font-family:var(--font-mono);font-size:10.5px;color:#93b7b4;letter-spacing:.06em;margin-top:2px">${[
                      visits ? `${visits} escucha${visits === 1 ? '' : 's'}` : 'sin sellar',
                      results ? `${results} en resultados` : '',
                      scenes ? `${scenes} escenas` : '',
                    ]
                      .filter(Boolean)
                      .join(' · ')}</div>`,
                  ];
                  return lines.join('');
                },
                { sticky: true, direction: 'top', offset: [0, -10], className: 'atlas-tip', opacity: 1 },
              );
              layer.on('click', () => code && latest.current.onSelect?.(latest.current.selected === code ? null : code));
            }}
          />
        </Pane>
        {allMarkers.map((m) => {
          const country = countryByCode(m.code)!;
          return (
            <Marker
              key={m.code}
              position={[country.lat, country.lng]}
              icon={markerIcon(m.count, { active: m.code === selected || m.code === focusCode, playing: m.code === playingCode })}
              eventHandlers={{ click: () => onSelect?.(m.code) }}
              zIndexOffset={m.code === playingCode ? 1000 : 0}
            />
          );
        })}
      </MapContainer>
      {!compact && (
        <div className="pointer-events-none absolute bottom-3 left-3 z-[500] flex items-center gap-2 rounded-md border border-kelp/60 bg-abyss/75 px-2.5 py-1 font-mono text-[10.5px] tracking-wider text-mist backdrop-blur">
          <span className="size-1.5 animate-pulse rounded-full bg-sonar" />
          <span ref={readout}>00.00°N  000.00°E</span>
        </div>
      )}
    </div>
  );
}
