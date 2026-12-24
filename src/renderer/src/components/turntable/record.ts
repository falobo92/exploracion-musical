import * as THREE from 'three';
import { GROOVE_INNER_R, LABEL_R_LP, VINYL_H, VINYL_R } from '@/lib/turntableMath';
import type { Keep } from './parts';

/** Medio agujero central: por él asoma el eje. */
export const HOLE_R = 0.044;

const smooth = (from: number, to: number, v: number) => {
  const t = Math.max(0, Math.min(1, (v - from) / (to - from)));
  return t * t * (3 - 2 * t);
};
/** Ruido repetible, entre -1 y 1. */
const noise = (n: number) => {
  const s = Math.sin(n * 12.9898) * 43758.5453;
  return (s - Math.floor(s)) * 2 - 1;
};
/** Ruido suave que da la vuelta entera sin costura. */
const wave = (angle: number, seed: number) => Math.sin(angle * 3 + seed) * 0.4 + Math.sin(angle * 7 + seed * 2.3) * 0.3 + Math.sin(angle * 17 + seed * 4.1) * 0.3;

/**
 * La superficie del disco en coordenadas polares: a lo ancho, del centro al borde; a lo alto, la vuelta.
 * Así toda la definición va a los surcos y no hay ondas falsas al alejarse. Los surcos no se dibujan uno a uno:
 * lo que se ve de lejos es cómo estiran la luz, y de eso se encarga la anisotropía del material.
 */
function createGrooves(shellac: boolean, anisotropy: number): { roughness: THREE.DataTexture; normal: THREE.DataTexture } {
  const [w, h] = [2048, 128];
  const rough = new Uint8Array(w * h * 4);
  const normal = new Uint8Array(w * h * 4);
  // Una cara de vinilo: varios temas de largo distinto. Una de goma laca lleva uno solo.
  const gaps = shellac ? [] : [0.842, 0.742, 0.607, 0.503];
  const [outer, inner] = [0.955, shellac ? 0.46 : GROOVE_INNER_R / VINYL_R];
  for (let y = 0; y < h; y++) {
    const angle = (y / h) * Math.PI * 2;
    for (let x = 0; x < w; x++) {
      const r = (x + 0.5) / w;
      // La música cambia el dibujo del surco: franjas más llenas y más vacías que giran con el disco.
      const lap = Math.floor(r * 150);
      const loud = 0.5 + 0.5 * wave(angle + r * 9, noise(lap) * 3) * (0.55 + 0.45 * noise(lap + 7));
      let value = shellac ? 0.5 + 0.07 * loud + 0.05 * noise(x) : 0.23 + 0.07 * loud + 0.04 * noise(x);
      let slope = 0;
      const plain = shellac ? 0.4 : 0.15;
      let bare = 1 - smooth(inner - 0.002, inner + 0.002, r) + smooth(outer - 0.002, outer + 0.002, r);
      for (const gap of gaps) {
        const off = r - gap;
        bare = Math.max(bare, 1 - smooth(0.0025, 0.0045, Math.abs(off)));
        slope += Math.exp(-((Math.abs(off) - 0.0042) ** 2) / 1.6e-6) * Math.sign(off) * 0.16;
      }
      // El surco de salida: una sola línea que se va cerrando hacia la galleta.
      const lead = inner - 0.006 - (angle / (Math.PI * 2)) * 0.026;
      for (const turn of [0, 0.026]) slope += Math.exp(-((r - lead + turn) ** 2) / 1.2e-6) * (r > lead - turn ? 0.35 : -0.35);
      // Y las vueltas sueltas de la entrada.
      if (r > outer) slope += Math.sin((r - outer) * 900 + angle) * 0.07 * (1 - smooth(0.982, 0.985, r));
      value += (plain - value) * Math.min(1, bare);
      const at = (y * w + x) * 4;
      rough[at] = rough[at + 1] = rough[at + 2] = Math.round(value * 255);
      const length = Math.hypot(slope, 1);
      normal[at] = Math.round((slope / length * 0.5 + 0.5) * 255);
      normal[at + 1] = 128;
      normal[at + 2] = Math.round((0.5 / length + 0.5) * 255);
      rough[at + 3] = normal[at + 3] = 255;
    }
  }
  const texture = (data: Uint8Array<ArrayBuffer>) => {
    const t = new THREE.DataTexture(data, w, h, THREE.RGBAFormat);
    t.wrapS = THREE.ClampToEdgeWrapping;
    t.wrapT = THREE.RepeatWrapping;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.magFilter = THREE.LinearFilter;
    t.generateMipmaps = true;
    t.anisotropy = anisotropy;
    t.needsUpdate = true;
    return t;
  };
  return { roughness: texture(rough), normal: texture(normal) };
}

/** El cuerpo del disco: borde redondeado con su reborde, campo de surcos hundido y resalte para la galleta. */
function recordGeometry(): THREE.BufferGeometry {
  const top = VINYL_H * 0.95;
  const label = LABEL_R_LP + 0.02;
  const profile: Array<[number, number]> = [
    [HOLE_R, 0], [VINYL_R - 0.012, 0], [VINYL_R - 0.004, VINYL_H * 0.16], [VINYL_R, VINYL_H * 0.45], [VINYL_R - 0.003, VINYL_H * 0.85], [VINYL_R - 0.011, VINYL_H * 1.08],
    [VINYL_R - 0.024, VINYL_H * 1.1], [VINYL_R - 0.04, VINYL_H], [VINYL_R - 0.052, top], [VINYL_R - 0.056, top], [1.2, top], [0.9, top], [label + 0.026, top],
    [label + 0.022, top], [label + 0.008, VINYL_H * 1.02], [label - 0.004, VINYL_H * 1.06], [label - 0.01, VINYL_H * 1.06], [HOLE_R + 0.004, VINYL_H * 1.06], [HOLE_R, VINYL_H * 0.9], [HOLE_R, 0],
  ];
  const geometry = new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(r, y)), 200);
  const position = geometry.attributes.position as THREE.BufferAttribute;
  const uv = geometry.attributes.uv as THREE.BufferAttribute;
  const normal = geometry.attributes.normal as THREE.BufferAttribute;
  const tangent = new Float32Array(position.count * 4);
  const [n, t, along] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  for (let i = 0; i < position.count; i++) {
    const [x, y, z] = [position.getX(i), position.getY(i), position.getZ(i)];
    const r = Math.hypot(x, z);
    // En el campo de surcos la luz la da solo el surco: la normal del torno la inclinaría hacia los bordes.
    if (Math.abs(y - top) < 1e-6 && r < VINYL_R - 0.053) normal.setXYZ(i, 0, 1, 0);
    n.fromBufferAttribute(normal, i);
    // Perpendicular a la vuelta: en el canto se dobla con él, sin anularse nunca.
    along.set(z / r, 0, -x / r);
    t.crossVectors(along, n).normalize().toArray(tangent, i * 4);
    tangent[i * 4 + 3] = 1;
    uv.setXY(i, r / VINYL_R, uv.getX(i));
  }
  // Tangente hacia fuera: el surco es estrecho en ese sentido, y ahí es donde se abre el brillo.
  geometry.setAttribute('tangent', new THREE.BufferAttribute(tangent, 4));
  return geometry;
}

export interface Pressing {
  mesh: THREE.Mesh;
  /** Vinilo negro o goma laca, que es más opaca y algo parda. */
  press(shellac: boolean): void;
  dispose(): void;
}

export function buildRecord(shellac: boolean, studio: THREE.Texture, maxAnisotropy: number, keep: Keep): Pressing {
  const material = keep(new THREE.MeshPhysicalMaterial({ roughness: 1, metalness: 0, envMap: studio }));
  let maps: ReturnType<typeof createGrooves> | undefined;
  const drop = () => {
    maps?.roughness.dispose();
    maps?.normal.dispose();
  };
  const press = (next: boolean) => {
    drop();
    maps = createGrooves(next, Math.min(16, maxAnisotropy));
    material.roughnessMap = maps.roughness;
    material.normalMap = maps.normal;
    material.color.setHex(next ? 0x14100e : 0x07080a);
    material.ior = next ? 1.5 : 1.62;
    material.anisotropy = next ? 0.6 : 0.8;
    material.envMapIntensity = next ? 0.4 : 0.42;
    material.clearcoat = next ? 0.1 : 0.3;
    material.clearcoatRoughness = next ? 0.4 : 0.1;
    material.needsUpdate = true;
  };
  press(shellac);
  const mesh = new THREE.Mesh(keep(recordGeometry()), material);
  // No da sombra: la de su propio reborde, de medio milímetro, saldría en puntitos.
  mesh.receiveShadow = true;
  mesh.name = 'vinyl-surface';
  return { mesh, press, dispose: drop };
}
