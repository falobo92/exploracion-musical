import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/** Se queda con lo que hay que soltar al cerrar la escena, y lo devuelve. */
export type Keep = <T extends { dispose: () => void }>(item: T) => T;

/** Una pieza torneada a partir de su perfil [radio, alto]. Cada tramo lleva su propia luz: así los cantos salen vivos. */
export function turned(profile: ReadonlyArray<readonly [number, number]>, segments = 64): THREE.BufferGeometry {
  const strips = profile.slice(1).map(([r, y], i) => new THREE.LatheGeometry([new THREE.Vector2(...profile[i]), new THREE.Vector2(r, y)], segments));
  const whole = mergeGeometries(strips);
  strips.forEach((strip) => strip.dispose());
  return whole;
}

/** Un cilindro moleteado, tumbado sobre el eje X: el agarre de una pieza que se gira con los dedos. */
export function knurled(radius: number, length: number, teeth: number, depth: number): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  for (let i = 0; i < teeth; i++) {
    for (const [at, r] of [[0, radius - depth], [0.3, radius], [0.7, radius]] as const) {
      const angle = ((i + at) / teeth) * Math.PI * 2;
      if (i || at) shape.lineTo(Math.cos(angle) * r, Math.sin(angle) * r);
      else shape.moveTo(Math.cos(angle) * r, Math.sin(angle) * r);
    }
  }
  shape.closePath();
  const geometry = new THREE.ExtrudeGeometry(shape, { depth: length, bevelEnabled: false });
  geometry.translate(0, 0, -length / 2);
  geometry.rotateY(Math.PI / 2);
  return geometry;
}

/** Una placa de canto redondeado con su perfil visto desde arriba (x, z), apoyada en `y`. */
export function plate(shape: THREE.Shape, height: number, bevel: number, y = 0): THREE.BufferGeometry {
  const geometry = new THREE.ExtrudeGeometry(shape, { depth: Math.max(0.001, height - bevel * 2), bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelOffset: -bevel, bevelSegments: 3, curveSegments: 14 });
  geometry.rotateX(Math.PI / 2);
  geometry.translate(0, y + height - bevel, 0);
  return geometry;
}

/** Un bloque con su perfil visto de lado (x, y) y el ancho a los dos lados de z = 0. */
export function sideCut(points: ReadonlyArray<readonly [number, number]>, width: number, bevel: number): THREE.BufferGeometry {
  const shape = new THREE.Shape(points.map(([x, y]) => new THREE.Vector2(x, y)));
  const depth = width - bevel * 2;
  const geometry = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelOffset: -bevel, bevelSegments: 3 });
  geometry.translate(0, 0, -depth / 2);
  return geometry;
}

/** Un alambre o un tubo que pasa por estos puntos. */
export function wire(points: ReadonlyArray<readonly [number, number, number]>, radius: number, steps = 28, around = 10): THREE.BufferGeometry {
  return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p))), steps, radius, around);
}
