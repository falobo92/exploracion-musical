import * as THREE from 'three';
import { countryByCode } from '@/data/countries';
import { tonesFrom } from '@/lib/print/kit';
import { drawLabelFace, labelGrain, LABEL_R, type LabelPrint } from '@/lib/print/label';
import { coverSources } from '@/lib/cover';
import type { DiscCentre } from '@/lib/discCentre';
import { formatCoords, localTimeOf } from '@/lib/turntableMath';
import { shapeOf } from '@/lib/worldGeometry';
import type { TabletopFinish } from '@/stores/settings';

export type ResolvedFinish = Exclude<TabletopFinish, 'auto'>;

/** Resuelve el acabado efectivo del plinto según la preferencia del usuario y el tema actual. */
export function resolveFinish(finish: TabletopFinish, light: boolean): ResolvedFinish {
  if (finish !== 'auto') return finish;
  return light ? 'silver' : 'obsidian';
}

/**
 * Genera un entorno de estudio minimalista por PMREM sin descargar ningún HDR externo.
 * Produce los brillos largos limpios del aluminio biselado, el titanio y los surcos del vinilo.
 */
export function createStudioEnv(renderer: THREE.WebGLRenderer, light: boolean): { envMap: THREE.Texture; dispose: () => void } {
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();

  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color(light ? 0xdde3e5 : 0x090c10);

  const panel = (w: number, h: number, color: number, intensity: number, pos: [number, number, number], lookAt: [number, number, number]) => {
    const mat = new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(intensity) });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
    mesh.position.set(...pos);
    mesh.lookAt(...lookAt);
    envScene.add(mesh);
  };

  // Softbox principal cenital-izquierda: dibuja los haces opuestos sobre el vinilo y el bisel.
  panel(11, 5.2, light ? 0xffffff : 0xf0f5fa, light ? 2.6 : 3.4, [-3.8, 6.2, 2.8], [-0.6, 0.5, 0]);
  // Softbox opuesto para la segunda franja anisotrópica en los surcos.
  panel(10, 4.0, light ? 0xf5f8f9 : 0xd2e1ee, light ? 1.8 : 2.3, [4.6, 5.4, -3.2], [-0.6, 0.5, 0]);
  // Tira lateral baja para dibujar un filo fino de luz en el bisel CNC del plinto.
  panel(12, 1.6, light ? 0xffffff : 0xc6d8e6, light ? 1.3 : 1.75, [-1.5, 2.1, 6.4], [0, 0.35, 0]);
  // Rim superior derecho para separar el brazo de titanio y las fundas traseras del fondo.
  panel(5.5, 3.2, 0xe8eff5, light ? 0.9 : 1.25, [5.2, 4.2, 2.4], [0.8, 0.6, -0.5]);

  const rt = pmrem.fromScene(envScene, 0.035);
  envScene.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      obj.geometry.dispose();
      (obj.material as THREE.Material).dispose();
    }
  });
  pmrem.dispose();

  return {
    envMap: rt.texture,
    dispose: () => rt.dispose(),
  };
}

/**
 * Textura PBR compartida para las fundas de cartón impreso mate:
 * fibra fina, doblez vertical junto al lomo izquierdo y tenue relieve circular del vinilo interior.
 */
export function createCardboardMaps(maxAnisotropy = 8): {
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  dispose: () => void;
} {
  const size = 512;
  const bumpCanvas = document.createElement('canvas');
  const roughCanvas = document.createElement('canvas');
  bumpCanvas.width = bumpCanvas.height = size;
  roughCanvas.width = roughCanvas.height = size;
  const bCtx = bumpCanvas.getContext('2d')!;
  const rCtx = roughCanvas.getContext('2d')!;

  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = '#c4c4c4';
  rCtx.fillRect(0, 0, size, size);

  // Grano de papel/cartón determinista.
  for (let i = 0; i < 6500; i++) {
    const s1 = Math.sin(i * 12.9898) * 43758.5453;
    const s2 = Math.sin(i * 78.233) * 19341.231;
    const x = (s1 - Math.floor(s1)) * size;
    const y = (s2 - Math.floor(s2)) * size;
    const v = 114 + ((i * 17) % 28);
    bCtx.fillStyle = `rgb(${v},${v},${v})`;
    bCtx.fillRect(x, y, 2, 1);
    const rv = 178 + ((i * 23) % 42);
    rCtx.fillStyle = `rgb(${rv},${rv},${rv})`;
    rCtx.fillRect(x, y, 2, 2);
  }

  // El doblez junto al lomo: el cartón cede ahí cada vez que se abre.
  const crease = bCtx.createLinearGradient(0, 0, 26, 0);
  crease.addColorStop(0, 'rgba(150,150,150,1)');
  crease.addColorStop(0.42, 'rgba(138,138,138,1)');
  crease.addColorStop(0.6, 'rgba(96,96,96,1)');
  crease.addColorStop(0.8, 'rgba(128,128,128,0.8)');
  crease.addColorStop(1, 'rgba(128,128,128,0)');
  bCtx.fillStyle = crease;
  bCtx.fillRect(0, 0, 26, size);

  // El disco de dentro acaba marcando su círculo.
  const c = size / 2;
  const ring = bCtx.createRadialGradient(c, c, size * 0.43, c, c, size * 0.485);
  ring.addColorStop(0, 'rgba(150,150,150,0)');
  ring.addColorStop(0.5, 'rgba(150,150,150,0.75)');
  ring.addColorStop(1, 'rgba(128,128,128,0)');
  bCtx.fillStyle = ring;
  bCtx.fillRect(0, 0, size, size);
  const worn = rCtx.createRadialGradient(c, c, size * 0.44, c, c, size * 0.478);
  worn.addColorStop(0, 'rgba(150,150,150,0)');
  worn.addColorStop(0.5, 'rgba(150,150,150,0.5)');
  worn.addColorStop(1, 'rgba(150,150,150,0)');
  rCtx.fillStyle = worn;
  rCtx.fillRect(0, 0, size, size);

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  bumpMap.anisotropy = roughnessMap.anisotropy = Math.min(8, maxAnisotropy);
  return {
    bumpMap,
    roughnessMap,
    dispose: () => {
      bumpMap.dispose();
      roughnessMap.dispose();
    },
  };
}

/** Promedia el color del borde izquierdo de una portada para teñir el lomo físico de la funda. */
export function sampleSpineColor(canvas: HTMLCanvasElement): string {
  const ctx = canvas.getContext('2d');
  if (!ctx) return '#22282e';
  const w = Math.max(4, Math.round(canvas.width * 0.04));
  const data = ctx.getImageData(0, 0, w, canvas.height).data;
  let r = 0;
  let g = 0;
  let b = 0;
  let n = 0;
  for (let i = 0; i < data.length; i += 16) {
    r += data[i];
    g += data[i + 1];
    b += data[i + 2];
    n += 1;
  }
  if (!n) return '#22282e';
  // Oscurece ligeramente para que el canto de cartón se lea realista bajo luz lateral.
  const darken = 0.72;
  return `rgb(${Math.round((r / n) * darken)},${Math.round((g / n) * darken)},${Math.round((b / n) * darken)})`;
}

/** Añade aros de prensado y textura de papel impreso a la etiqueta central de un LP. */
function applyLabelDetail(ctx: CanvasRenderingContext2D, size: number): void {
  const c = size / 2;
  // Aros clásicos del troquelado de prensado.
  for (const [ratio, alpha, width] of [
    [0.34, 0.22, 3],
    [0.355, 0.14, 1.5],
    [0.92, 0.24, 3],
  ] as const) {
    ctx.strokeStyle = `rgba(0,0,0,${alpha})`;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.arc(c, c, c * ratio, 0, Math.PI * 2);
    ctx.stroke();
  }
  // Micro-sombra sutil en el borde interior del agujero y en el canto exterior de la etiqueta.
  const inner = ctx.createRadialGradient(c, c, c * 0.06, c, c, c * 0.18);
  inner.addColorStop(0, 'rgba(0,0,0,0.42)');
  inner.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = inner;
  ctx.fillRect(0, 0, size, size);

  const outer = ctx.createRadialGradient(c, c, c * 0.86, c, c, c);
  outer.addColorStop(0, 'rgba(0,0,0,0)');
  outer.addColorStop(1, 'rgba(0,0,0,0.28)');
  ctx.fillStyle = outer;
  ctx.fillRect(0, 0, size, size);
}

/** Genera mapa de micro-cepillado lineal para aluminio anodizado o veta suave de nogal oscuro. */
export function createPlinthSurface(finish: ResolvedFinish): {
  map: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  color: number;
  metalness: number;
  roughness: number;
  dispose: () => void;
} {
  const w = 512;
  const h = 512;
  const colorCanvas = document.createElement('canvas');
  const roughCanvas = document.createElement('canvas');
  colorCanvas.width = roughCanvas.width = w;
  colorCanvas.height = roughCanvas.height = h;
  const cCtx = colorCanvas.getContext('2d')!;
  const rCtx = roughCanvas.getContext('2d')!;

  if (finish === 'walnut') {
    cCtx.fillStyle = '#3c2a20';
    cCtx.fillRect(0, 0, w, h);
    rCtx.fillStyle = '#a8a8a8';
    rCtx.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y++) {
      const grain = Math.sin(y * 0.17) * 0.4 + Math.sin(y * 0.043 + 1.2) * 0.6;
      const alpha = 0.04 + 0.07 * Math.abs(grain);
      cCtx.fillStyle = grain > 0 ? `rgba(110,74,50,${alpha})` : `rgba(22,13,8,${alpha + 0.03})`;
      cCtx.fillRect(0, y, w, 1);
      const rv = Math.round(148 + grain * 26);
      rCtx.fillStyle = `rgb(${rv},${rv},${rv})`;
      rCtx.fillRect(0, y, w, 1);
    }
  } else {
    const isSilver = finish === 'silver';
    cCtx.fillStyle = isSilver ? '#d5d9dc' : '#1b2025';
    cCtx.fillRect(0, 0, w, h);
    rCtx.fillStyle = isSilver ? '#5e5e5e' : '#737373';
    rCtx.fillRect(0, 0, w, h);

    // Cepillado fino determinista (sin parpadeos ni ruido aleatorio excesivo).
    for (let y = 0; y < h; y++) {
      const s = Math.sin(y * 12.9898) * 43758.5453;
      const frac = s - Math.floor(s);
      const alpha = isSilver ? 0.025 + frac * 0.045 : 0.02 + frac * 0.04;
      cCtx.fillStyle = frac > 0.5 ? `rgba(255,255,255,${alpha})` : `rgba(0,0,0,${alpha})`;
      cCtx.fillRect(0, y, w, 1);
      const baseR = isSilver ? 92 : 108;
      const rv = Math.round(baseR + (frac - 0.5) * 34);
      rCtx.fillStyle = `rgb(${rv},${rv},${rv})`;
      rCtx.fillRect(0, y, w, 1);
    }
  }

  const map = new THREE.CanvasTexture(colorCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(1.2, 1.2);
  map.anisotropy = 4;

  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  roughnessMap.wrapS = roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.repeat.set(1.2, 1.2);
  roughnessMap.anisotropy = 4;

  return {
    map,
    roughnessMap,
    color: finish === 'walnut' ? 0xffffff : finish === 'silver' ? 0xe7ebee : 0xffffff,
    metalness: finish === 'walnut' ? 0.05 : finish === 'silver' ? 0.84 : 0.78,
    roughness: finish === 'walnut' ? 0.78 : finish === 'silver' ? 0.34 : 0.42,
    dispose: () => {
      map.dispose();
      roughnessMap.dispose();
    },
  };
}

/** Un tramo del canto del plato: dos hileras de puntos que, girando a la velocidad justa, parecen quietas. Se repite a lo largo. */
export function createStrobeEdgeTexture(light: boolean): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = [128, 64];
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = light ? '#a7adb2' : '#3a4046';
  ctx.fillRect(0, 0, 128, 64);
  ctx.fillStyle = light ? '#eef1f2' : '#d5dadd';
  for (const [y, r, n] of [[21, 9, 4], [46, 6, 4]] as const) {
    for (let i = 0; i < n; i++) {
      ctx.beginPath();
      ctx.arc(((i + 0.5) / n) * 128, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.repeat.set(72, 1);
  tex.anisotropy = 16;
  return tex;
}

export interface CartographicScreenData {
  countryCode?: string;
  kind: 'song' | 'radio' | 'archive';
  art?: 'label' | 'cover';
  playing: boolean;
  accentHex: string;
  year?: string;
  now?: Date;
}

/**
 * Dibuja el visor cartográfico monocromático fresado en la esquina inferior derecha del plinto:
 * silueta vectorial real del país (desde `SHAPES`), coordenadas, hora local y estado de giro.
 */
export function drawCartographicScreen(canvas: HTMLCanvasElement, data: CartographicScreenData): void {
  const w = canvas.width;
  const h = canvas.height;
  const ctx = canvas.getContext('2d')!;

  // Fondo de instrumento oscuro tipo OLED mate.
  ctx.fillStyle = '#070a0d';
  ctx.fillRect(0, 0, w, h);

  // Retícula milimétrica sutil.
  ctx.strokeStyle = 'rgba(214,232,240,0.065)';
  ctx.lineWidth = 1;
  for (let x = 32; x < w; x += 32) {
    ctx.beginPath();
    ctx.moveTo(x + 0.5, 0);
    ctx.lineTo(x + 0.5, h);
    ctx.stroke();
  }
  for (let y = 32; y < h; y += 32) {
    ctx.beginPath();
    ctx.moveTo(0, y + 0.5);
    ctx.lineTo(w, y + 0.5);
    ctx.stroke();
  }

  const code = data.countryCode?.toUpperCase();
  const country = code ? countryByCode(code) : undefined;
  const shape = code ? shapeOf(code) : undefined;

  // Silueta vectorial real del país centrada en la zona principal del visor.
  if (shape?.polygons?.length) {
    let minLng = Infinity;
    let maxLng = -Infinity;
    let minLat = Infinity;
    let maxLat = -Infinity;
    // Seleccionamos los polígonos cercanos al centro principal para no encoger países con territorios lejanos.
    const refLng = country?.lng ?? shape.label.lng;
    const refLat = country?.lat ?? shape.label.lat;
    const near = shape.polygons.filter((poly) => {
      const ring = poly[0];
      if (!ring?.length) return false;
      const sample = ring[0];
      return Math.abs(sample[0] - refLng) < 42 && Math.abs(sample[1] - refLat) < 34;
    });
    const used = near.length ? near : [shape.polygons[0]];
    for (const poly of used) {
      for (const [lng, lat] of poly[0]) {
        if (lng < minLng) minLng = lng;
        if (lng > maxLng) maxLng = lng;
        if (lat < minLat) minLat = lat;
        if (lat > maxLat) maxLat = lat;
      }
    }
    const spanLng = Math.max(0.5, maxLng - minLng);
    const spanLat = Math.max(0.5, maxLat - minLat);
    const cosLat = Math.max(0.35, Math.cos(((minLat + maxLat) / 2) * (Math.PI / 180)));
    const padX = 56;
    const padTop = 34;
    const padBottom = 86;
    const availW = w - padX * 2;
    const availH = h - padTop - padBottom;
    const scale = Math.min(availW / (spanLng * cosLat), availH / spanLat);
    const midLng = (minLng + maxLng) / 2;
    const midLat = (minLat + maxLat) / 2;
    const cx = w / 2;
    const cy = padTop + availH / 2;

    ctx.beginPath();
    for (const poly of used) {
      for (const ring of poly) {
        ring.forEach(([lng, lat], i) => {
          const x = cx + (lng - midLng) * cosLat * scale;
          const y = cy - (lat - midLat) * scale;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
        ctx.closePath();
      }
    }
    ctx.fillStyle = 'rgba(142,197,255,0.12)';
    ctx.fill();
    ctx.strokeStyle = data.playing ? '#8ec5ff' : 'rgba(214,232,240,0.48)';
    ctx.lineWidth = 3;
    ctx.lineJoin = 'round';
    ctx.stroke();
  } else {
    // Sin país confirmado: marca circular minimalista de radar/atlas.
    ctx.strokeStyle = 'rgba(214,232,240,0.22)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(w / 2, 118, 46, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.ellipse(w / 2, 118, 22, 46, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(w / 2 - 46, 118);
    ctx.lineTo(w / 2 + 46, 118);
    ctx.stroke();
  }

  // Esquina superior: velocidad / estado.
  const rpmText = data.art === 'label' ? '78 RPM' : data.kind === 'radio' ? 'DIRECTO' : '33⅓ RPM';
  ctx.fillStyle = data.playing ? data.accentHex : 'rgba(240,241,237,0.42)';
  ctx.beginPath();
  ctx.arc(32, 32, 6, 0, Math.PI * 2);
  ctx.fill();

  ctx.font = '600 22px "Archivo Variable", Archivo, system-ui, sans-serif';
  ctx.fillStyle = 'rgba(240,241,237,0.82)';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(rpmText, 48, 33);

  const timeStr = data.art === 'label' && data.year ? data.year : localTimeOf(code, data.now);
  if (timeStr) {
    ctx.textAlign = 'right';
    ctx.fillStyle = 'rgba(240,241,237,0.95)';
    ctx.fillText(timeStr, w - 26, 33);
  }

  // Línea separadora inferior.
  ctx.strokeStyle = 'rgba(214,232,240,0.16)';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(26, h - 72);
  ctx.lineTo(w - 26, h - 72);
  ctx.stroke();

  // Pie de telemetría: código ISO + coordenadas.
  const bottomLeft = code && country ? `${code} · ${formatCoords(country.lat, country.lng)}` : data.kind === 'radio' ? 'RADIO MUNDIAL' : 'ATLAS SÓNICO';
  ctx.textAlign = 'left';
  ctx.font = '600 23px "Archivo Variable", Archivo, system-ui, sans-serif';
  ctx.fillStyle = '#f0f1ed';
  ctx.fillText(bottomLeft, 26, h - 36);
}

/** Dibuja una funda o etiqueta procedural elegante cuando falta portada o CORS impide leerla. */
export function drawFallbackArt(canvas: HTMLCanvasElement, label: string, seedText: string, circular = false): void {
  const s = canvas.width;
  const ctx = canvas.getContext('2d')!;
  let hash = 2166136261;
  for (let i = 0; i < seedText.length; i++) {
    hash ^= seedText.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const palette = [
    ['#2a3a46', '#d9a45c'],
    ['#36282a', '#c97b63'],
    ['#24352f', '#74a892'],
    ['#2b2d3c', '#8ea8d8'],
    ['#342c24', '#d4b483'],
  ];
  const [bg, ink] = palette[Math.abs(hash) % palette.length];
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, s, s);

  // Surcos geométricos limpios tipo carátula impresa.
  ctx.strokeStyle = ink;
  ctx.globalAlpha = 0.28;
  ctx.lineWidth = Math.max(2, s * 0.008);
  for (let r = s * 0.14; r < s * 0.62; r += s * 0.05) {
    ctx.beginPath();
    ctx.arc(s / 2, s / 2, r, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;

  if (!circular) {
    ctx.fillStyle = '#f0f1ed';
    ctx.font = `600 ${Math.round(s * 0.075)}px "Archivo Variable", Archivo, system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const short = label.trim().slice(0, 22);
    ctx.fillText(short, s / 2, s / 2, s * 0.8);
  } else {
    ctx.fillStyle = ink;
    ctx.beginPath();
    ctx.arc(s / 2, s / 2, s * 0.08, 0, Math.PI * 2);
    ctx.fill();
  }
}

/** Sin la letra cargada, la galleta saldría impresa con otra. */
export async function lettersFor(text: string): Promise<void> {
  await Promise.all([600, 680].map((weight) => document.fonts.load(`${weight} 40px "Archivo Variable"`, `Atlas Sónico 0123456789${text}`))).catch(() => {});
}

/** Imprime la galleta del disco con los colores de su portada. Es la misma que sale al compartir en «Etiqueta». */
export function printLabel(target: HTMLCanvasElement, cover: HTMLCanvasElement, song: LabelPrint): void {
  const c = target.getContext('2d')!;
  c.save();
  c.scale(target.width / (LABEL_R * 2), target.height / (LABEL_R * 2));
  c.translate(LABEL_R, LABEL_R);
  drawLabelFace(c, song, tonesFrom(cover));
  labelGrain(c);
  c.restore();
}

/** Carga la mejor imagen de portada o etiqueta sobre un canvas limpio respetando CORS y centro del agujero. */
export async function loadArtCanvas(
  size: number,
  options: {
    src?: string;
    videoId?: string;
    title: string;
    circular?: boolean;
    contain?: boolean;
    centre?: DiscCentre | null;
    signal?: AbortSignal;
  },
): Promise<HTMLCanvasElement> {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const urls = coverSources(options.src, options.videoId, 1080);

  for (const url of urls) {
    if (options.signal?.aborted) break;
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.crossOrigin = 'anonymous';
        el.referrerPolicy = 'no-referrer';
        el.onload = () => (el.naturalWidth > 120 ? resolve(el) : reject(new Error('pequeña')));
        el.onerror = () => reject(new Error('carga'));
        el.src = url;
      });
      if (options.signal?.aborted) break;
      ctx.fillStyle = options.contain ? '#11161a' : '#0a0d10';
      ctx.fillRect(0, 0, size, size);

      if (options.contain) {
        const pad = size * 0.14;
        const scale = Math.min((size - pad * 2) / img.naturalWidth, (size - pad * 2) / img.naturalHeight);
        const w = img.naturalWidth * scale;
        const h = img.naturalHeight * scale;
        ctx.drawImage(img, (size - w) / 2, (size - h) / 2, w, h);
      } else {
        const side = Math.min(img.naturalWidth, img.naturalHeight);
        const sx = (img.naturalWidth - side) / 2;
        const sy = (img.naturalHeight - side) / 2;
        const c = options.centre;
        if (options.circular && c) {
          const zoom = 1.07;
          const drawSize = size * zoom;
          const dx = (size - drawSize) / 2 - c.x * drawSize;
          const dy = (size - drawSize) / 2 - c.y * drawSize;
          ctx.drawImage(img, sx, sy, side, side, dx, dy, drawSize, drawSize);
        } else {
          ctx.drawImage(img, sx, sy, side, side, 0, 0, size, size);
        }
      }
      if (options.circular && !options.centre) applyLabelDetail(ctx, size);
      return canvas;
    } catch {
      // Probamos la siguiente resolución o respaldo procedural.
    }
  }

  drawFallbackArt(canvas, options.title, `${options.title}|${options.src ?? options.videoId ?? ''}`, options.circular);
  if (options.circular && !options.centre) applyLabelDetail(ctx, size);
  return canvas;
}
