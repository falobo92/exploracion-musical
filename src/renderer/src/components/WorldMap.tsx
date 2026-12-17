import { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import { GeoJSON, MapContainer, Marker, Pane, useMap, ZoomControl } from 'react-leaflet';
import { feature } from 'topojson-client';
import type { Feature, FeatureCollection, Geometry, Position } from 'geojson';
import type { GeometryCollection, Topology } from 'topojson-specification';
import world from 'world-atlas/countries-50m.json';
import { SCENES } from '@/data/scenes';
import { countryByCode, countryByName, countryByNumeric, type ContinentCode } from '@/data/countries';
import { cx } from '@/lib/cx';
import { heatLevel } from '@/lib/listening';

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
  /** Mapa de calor: puntaje por país, pintado en 5 tramos del acento. */
  heat?: Map<string, number>;
  /** Texto extra del tooltip (reemplaza el detalle por defecto). */
  describe?: (code: string) => string;
  selected?: string | null;
  onSelect?: (code: string | null) => void;
  playingCode?: string;
  focusCode?: string;
  highlightContinent?: ContinentCode | '';
  /** Vuela al país seleccionado. */
  follow?: boolean;
  /** Zona tapada por una tarjeta: el país se centra en el espacio que queda libre. */
  focusInset?: { right?: number; bottomRatio?: number };
  className?: string;
  compact?: boolean;
}

/** Colores del mapa: se leen de las variables CSS para respetar el tema y el acento. */
interface Palette {
  land: string;
  border: string;
  accent: string;
}

function readPalette(): Palette {
  const css = getComputedStyle(document.documentElement);
  const v = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback;
  return { land: v('--land', '#e6e3db'), border: v('--paper', '#f6f5f1'), accent: v('--accent', '#0057b8') };
}

function usePalette(): Palette {
  const [palette, setPalette] = useState(readPalette);
  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const update = () => setPalette(readPalette());
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  return palette;
}

/** Opacidad del acento por tramo del mapa de calor (0 = sin escuchas). */
export const HEAT_OPACITY = [0, 0.16, 0.32, 0.5, 0.7, 0.92] as const;

function countryStyle(
  code: string | undefined,
  opts: { passport?: Map<string, number>; heat?: Map<string, number>; selected?: string | null; continent?: string; max: number; palette: Palette },
): L.PathOptions {
  const { land, border, accent } = opts.palette;
  const base = { color: border, weight: 0.7, opacity: 1 };
  if (opts.heat) {
    const level = heatLevel((code && opts.heat.get(code)) || 0, opts.max);
    const selected = code && code === opts.selected;
    if (!level) return { ...base, fillColor: land, fillOpacity: 1, ...(selected ? { color: accent, weight: 2 } : {}) };
    return { ...base, fillColor: accent, fillOpacity: HEAT_OPACITY[level], ...(selected ? { color: accent, weight: 2 } : {}) };
  }
  if (code && code === opts.selected) return { ...base, fillColor: accent, fillOpacity: 0.9 };
  const visits = (code && opts.passport?.get(code)) || 0;
  if (visits > 0) {
    const level = Math.log(1 + visits) / Math.log(1 + Math.max(opts.max, 4));
    return { ...base, fillColor: accent, fillOpacity: 0.16 + level * 0.34 };
  }
  const country = countryByCode(code);
  if (opts.continent && country?.continent === opts.continent) return { ...base, fillColor: accent, fillOpacity: 0.1 };
  return { ...base, fillColor: land, fillOpacity: 1 };
}

function markerIcon(count: number, state: { active: boolean; playing: boolean }) {
  return L.divIcon({
    className: '',
    iconSize: [30, 20],
    iconAnchor: [15, 10],
    html: `<div class="atlas-marker${state.active ? ' is-active' : ''}${state.playing ? ' is-playing' : ''}" style="width:30px;height:20px"><span>${count > 99 ? '99+' : count}</span></div>`,
  });
}

/** Vuela al país seleccionado y ajusta el tamaño al cambiar el contenedor. */
function MapEffects({ selected, follow, inset }: { selected?: string | null; follow?: boolean; inset?: WorldMapProps['focusInset'] }) {
  const map = useMap();
  const focusedCountry = follow ? selected : null;
  const insetRef = useRef(inset);
  insetRef.current = inset;
  useEffect(() => {
    const el = map.getContainer();
    // Encuadra el mundo habitado según el tamaño real del contenedor.
    const observer = new ResizeObserver(() => {
      map.invalidateSize({ pan: false });
      if (el.clientWidth > 0 && el.clientHeight > 0 && !focusedCountry) {
        map.stop().fitBounds(WORLD_VIEW, { animate: false, padding: [8, 8] });
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [map, focusedCountry]);
  useEffect(() => {
    if (!follow || !selected) return;
    const country = countryByCode(selected);
    if (!country) return;
    const zoom = Math.max(map.getZoom(), 3.25);
    const pad = insetRef.current;
    const shift = L.point((pad?.right ?? 0) / 2, ((pad?.bottomRatio ?? 0) * map.getSize().y) / 2);
    const center = map.unproject(map.project([country.lat, country.lng], zoom).add(shift), zoom);
    map.flyTo(center, zoom, { duration: 0.8, animate: !window.matchMedia('(prefers-reduced-motion: reduce)').matches });
  }, [map, selected, follow]);
  return null;
}

export function WorldMap({ markers = [], passport, heat, describe, selected = null, onSelect, playingCode, focusCode, highlightContinent = '', follow = false, focusInset, className, compact }: WorldMapProps) {
  const geoRef = useRef<L.GeoJSON | null>(null);
  const palette = usePalette();
  const values = heat ?? passport;
  const max = useMemo(() => Math.max(0, ...(values ? [...values.values()] : [0])), [values]);
  const latest = useRef({ passport, selected, highlightContinent, max, onSelect, markers, describe });
  latest.current = { passport, selected, highlightContinent, max, onSelect, markers, describe };

  // Leaflet no re-estiliza GeoJSON con props: lo hacemos a mano.
  useEffect(() => {
    geoRef.current?.setStyle((f) => countryStyle((f as CountryFeature).properties.code, { passport, heat, selected, continent: highlightContinent, max, palette }));
  }, [passport, heat, selected, highlightContinent, max, palette]);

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
        minZoom={0.25}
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
        <MapEffects selected={selected} follow={follow} inset={focusInset} />
        <Pane name="countries" style={{ zIndex: 300 }} className="atlas-countries-pane">
          <GeoJSON
            ref={geoRef}
            data={COUNTRY_SHAPES}
            style={(f) => countryStyle((f as CountryFeature).properties.code, { passport, heat, selected, continent: highlightContinent, max, palette })}
            onEachFeature={(f, layer) => {
              const { code, name } = (f as CountryFeature).properties;
              const country = countryByCode(code);
              (layer as L.Path).options.className = 'atlas-country';
              layer.bindTooltip(
                () => {
                  const now = latest.current;
                  if (now.describe && code) {
                    const text = now.describe(code);
                    return `<span>${country?.name ?? name}</span>${text ? `<span style="opacity:.6;font-weight:400"> · ${text}</span>` : ''}`;
                  }
                  const visits = (code && now.passport?.get(code)) || 0;
                  const results = now.markers.find((m) => m.code === code)?.count ?? 0;
                  const scenes = code ? SCENES[code]?.length ?? 0 : 0;
                  const detail = [
                    scenes ? `${scenes} escenas` : '',
                    results ? `${results} en resultados` : '',
                    visits ? `${visits} escuchada${visits === 1 ? '' : 's'}` : '',
                  ]
                    .filter(Boolean)
                    .join(' · ');
                  const lines = [`<span>${country?.name ?? name}</span>`, detail ? `<span style="opacity:.6;font-weight:400"> · ${detail}</span>` : ''];
                  return lines.join('');
                },
                { sticky: true, direction: 'top', offset: [0, -12], className: 'atlas-tip', opacity: 1 },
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
    </div>
  );
}
