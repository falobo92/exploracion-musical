import * as THREE from 'three';
import { ARM_LENGTH, HEAD_OFFSET, LIFT_PITCH, PIVOT_X, PIVOT_Z, PLINTH_TOP, REST_R, VINYL_TOP_Y, armYawForRadius } from '@/lib/turntableMath';
import { knurled, plate, sideCut, turned, wire, type Keep } from './parts';

/** Alto del eje del brazo, y lo que baja la aguja desde ahí para tocar el surco. */
const AXIS_Y = PLINTH_TOP + 0.32;
const TIP_Y = VINYL_TOP_Y - AXIS_Y;
/** De la punta del tubo a la aguja, a lo largo del cabezal. */
const REACH = 0.45;
const HEAD_X = ARM_LENGTH - REACH * Math.cos(HEAD_OFFSET);
const HEAD_Z = -REACH * Math.sin(HEAD_OFFSET);

/** La línea del tubo: recta desde el eje y curva en J al final, para que la cápsula llegue paralela al surco. */
class ArmLine extends THREE.Curve<THREE.Vector3> {
  private readonly bend = new THREE.CubicBezierCurve3(
    new THREE.Vector3(0.9, 0, 0),
    new THREE.Vector3(1.3, 0, 0),
    new THREE.Vector3(HEAD_X - 0.3 * Math.cos(HEAD_OFFSET), 0, HEAD_Z - 0.3 * Math.sin(HEAD_OFFSET)),
    new THREE.Vector3(HEAD_X, 0, HEAD_Z),
  );
  override getPoint(t: number, target = new THREE.Vector3()): THREE.Vector3 {
    return t < 0.5 ? target.set(-0.1 + (t / 0.5) * 1, 0, 0) : this.bend.getPoint((t - 0.5) / 0.5, target);
  }
}

/** El anillo numerado del contrapeso, que dice con cuánto peso apoya la aguja. */
function dialTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 64;
  const c = canvas.getContext('2d')!;
  c.fillStyle = '#121518';
  c.fillRect(0, 0, 1024, 64);
  c.fillStyle = '#e9ecea';
  c.font = '600 26px "Archivo Variable", Archivo, system-ui, sans-serif';
  c.textAlign = 'center';
  for (let i = 0; i < 40; i++) {
    const x = (i + 0.5) * 25.6;
    c.fillRect(x - 1, 0, 2.4, i % 5 ? 14 : 24);
    if (i % 10 === 0) c.fillText(String((i / 10) % 4), x, 54);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

export interface Arm {
  /** Mueve el brazo: ángulo sobre el disco y altura de la aguja. */
  pose(yaw: number, pitch: number): void;
  /** El color de la aguja, el de lo que suena. */
  tint(accent: string): void;
}

/** El brazo entero: base, cardán, tubo en J, contrapeso, cabezal con su cápsula y el apoyo donde descansa. */
export function buildArm(scene: THREE.Object3D, studio: THREE.Texture, keep: Keep): Arm {
  const chrome = keep(new THREE.MeshPhysicalMaterial({ envMap: studio, color: 0xe6e8ea, metalness: 1, roughness: 0.13, envMapIntensity: 1.35 }));
  const satin = keep(new THREE.MeshPhysicalMaterial({ envMap: studio, color: 0xc6cacd, metalness: 1, roughness: 0.3, envMapIntensity: 1.2 }));
  const black = keep(new THREE.MeshPhysicalMaterial({ envMap: studio, color: 0x15181b, metalness: 0.55, roughness: 0.42, clearcoat: 0.35, clearcoatRoughness: 0.4 }));
  const plastic = keep(new THREE.MeshPhysicalMaterial({ envMap: studio, color: 0x1a1c1f, metalness: 0, roughness: 0.42, clearcoat: 0.5, clearcoatRoughness: 0.25 }));
  const stylusPlastic = keep(new THREE.MeshPhysicalMaterial({ envMap: studio, color: 0xffffff, metalness: 0, roughness: 0.3, clearcoat: 0.7, clearcoatRoughness: 0.15 }));
  const rubber = keep(new THREE.MeshStandardMaterial({ color: 0x0e1012, metalness: 0, roughness: 0.9 }));

  const add = (parent: THREE.Object3D, geometry: THREE.BufferGeometry, material: THREE.Material | THREE.Material[], x = 0, y = 0, z = 0) => {
    const mesh = new THREE.Mesh(keep(geometry), material);
    mesh.position.set(x, y, z);
    mesh.castShadow = mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  };

  // ── Base: plato torneado, aro de altura y columna ──
  const base = new THREE.Group();
  base.position.set(PIVOT_X, PLINTH_TOP, PIVOT_Z);
  scene.add(base);
  add(base, turned([[0.4, 0], [0.4, 0.028], [0.388, 0.04], [0.3, 0.04], [0.3, 0.075], [0.288, 0.087], [0.17, 0.087]], 96), black);
  add(base, turned([[0.402, 0.02], [0.402, 0.03], [0.39, 0.042], [0.378, 0.042]], 96), chrome);
  const heightRing = knurled(0.19, 0.06, 72, 0.007);
  heightRing.rotateZ(Math.PI / 2);
  add(base, heightRing, satin, 0, 0.117, 0);
  add(base, turned([[0.17, 0.147], [0.12, 0.158], [0.105, 0.17], [0.105, 0.215], [0.095, 0.225], [0, 0.225]]), black);

  // Regulador lateral, con su marca.
  const skate = new THREE.Group();
  skate.position.set(0.225, 0.04, 0.225);
  base.add(skate);
  const skateGrip = knurled(0.056, 0.05, 30, 0.005);
  skateGrip.rotateZ(Math.PI / 2);
  add(skate, skateGrip, satin, 0, 0.03, 0);
  add(skate, turned([[0.05, 0.055], [0.044, 0.061], [0, 0.061]], 40), chrome);
  add(skate, new THREE.BoxGeometry(0.006, 0.003, 0.032), black, 0, 0.0625, -0.022);

  // ── Lo que gira en horizontal: la horquilla del cardán ──
  const yawGroup = new THREE.Group();
  yawGroup.position.set(PIVOT_X, AXIS_Y, PIVOT_Z);
  scene.add(yawGroup);
  const ring = (radius: number, thick: number, wide: number) => {
    const geometry = turned([[radius - thick, -wide / 2], [radius - 0.006, -wide / 2], [radius, -wide / 2 + 0.006], [radius, wide / 2 - 0.006], [radius - 0.006, wide / 2], [radius - thick, wide / 2], [radius - thick, -wide / 2]], 72);
    geometry.rotateZ(Math.PI / 2);
    return geometry;
  };
  add(yawGroup, ring(0.168, 0.026, 0.075), satin);
  // Los rodamientos, a los dos lados.
  for (const side of [-1, 1]) {
    const cap = turned([[0, 0.034], [0.022, 0.034], [0.03, 0.026], [0.03, 0]], 32);
    cap.rotateX((side * Math.PI) / 2);
    add(yawGroup, cap, chrome, 0, 0, side * 0.166);
    const pin = new THREE.CylinderGeometry(0.009, 0.009, 0.075, 14);
    pin.rotateX(Math.PI / 2);
    add(yawGroup, pin, chrome, 0, 0, side * 0.108);
  }

  // ── Lo que además sube y baja ──
  const pitchGroup = new THREE.Group();
  yawGroup.add(pitchGroup);
  add(pitchGroup, ring(0.082, 0.05, 0.12), black);
  const armLine = new ArmLine();
  add(pitchGroup, new THREE.TubeGeometry(armLine, 110, 0.034, 20), chrome);
  const sleeve = turned([[0.034, 0], [0.05, 0.004], [0.05, 0.11], [0.044, 0.118], [0.034, 0.118]], 40);
  sleeve.rotateZ(-Math.PI / 2);
  add(pitchGroup, sleeve, satin, 0.06, 0, 0);

  const stub = turned([[0.027, 0.06], [0.027, 0.62], [0.02, 0.63], [0, 0.63]], 32);
  stub.rotateZ(Math.PI / 2);
  add(pitchGroup, stub, chrome);
  const weight = turned([[0.03, 0], [0.142, 0], [0.152, 0.01], [0.152, 0.075]], 96);
  weight.rotateZ(Math.PI / 2);
  add(pitchGroup, weight, satin, -0.34, 0, 0);
  add(pitchGroup, knurled(0.153, 0.075, 110, 0.005), satin, -0.4525, 0, 0);
  const weightBack = turned([[0.152, 0], [0.152, 0.02], [0.138, 0.034], [0.07, 0.034], [0.064, 0.026], [0.03, 0.026]], 96);
  weightBack.rotateZ(Math.PI / 2);
  add(pitchGroup, weightBack, satin, -0.49, 0, 0);
  const dialMat = keep(new THREE.MeshStandardMaterial({ map: keep(dialTexture()), roughness: 0.55, metalness: 0.1 }));
  const dial = new THREE.CylinderGeometry(0.126, 0.126, 0.05, 96, 1, true);
  dial.rotateZ(-Math.PI / 2);
  add(pitchGroup, dial, dialMat, -0.315, 0, 0);
  const dialFace = turned([[0.03, 0], [0.12, 0], [0.126, 0.006]], 72);
  dialFace.rotateZ(Math.PI / 2);
  add(pitchGroup, dialFace, black, -0.284, 0, 0);

  // ── Cabezal: gira hacia el centro del disco, para que la cápsula mire a lo largo del surco ──
  const head = new THREE.Group();
  head.position.set(HEAD_X, 0, HEAD_Z);
  head.rotation.y = -HEAD_OFFSET;
  pitchGroup.add(head);
  const collar = knurled(0.05, 0.075, 40, 0.004);
  add(head, collar, satin, 0.02, 0, 0);
  const cuff = turned([[0.034, -0.03], [0.044, -0.022], [0.044, -0.018], [0.05, -0.016]], 32);
  cuff.rotateZ(-Math.PI / 2);
  add(head, cuff, chrome);

  const shell = new THREE.Shape();
  shell.moveTo(0.05, -0.042);
  shell.lineTo(0.1, -0.042);
  shell.bezierCurveTo(0.15, -0.042, 0.15, -0.095, 0.21, -0.095);
  shell.lineTo(0.43, -0.088);
  shell.quadraticCurveTo(0.478, -0.084, 0.48, -0.04);
  shell.lineTo(0.48, 0.04);
  shell.quadraticCurveTo(0.478, 0.084, 0.43, 0.088);
  shell.lineTo(0.21, 0.095);
  shell.bezierCurveTo(0.15, 0.095, 0.15, 0.042, 0.1, 0.042);
  shell.lineTo(0.05, 0.042);
  shell.closePath();
  // Las dos ranuras por donde se ajusta la cápsula.
  for (const z of [-0.052, 0.052]) {
    const slot = new THREE.Path();
    slot.absarc(0.24, z, 0.0135, Math.PI / 2, -Math.PI / 2, false);
    slot.absarc(0.39, z, 0.0135, -Math.PI / 2, Math.PI / 2, false);
    slot.closePath();
    shell.holes.push(slot);
  }
  add(head, plate(shell, 0.03, 0.007, -0.012), satin);
  for (const z of [-0.052, 0.052]) {
    add(head, turned([[0.021, 0], [0.021, 0.012], [0.017, 0.018], [0, 0.018]], 24), chrome, 0.315, 0.017, z);
    add(head, new THREE.BoxGeometry(0.03, 0.003, 0.0045), black, 0.315, 0.0352, z);
  }
  // La uña para levantarlo, hacia fuera del disco.
  add(head, wire([[0.33, 0.004, -0.08], [0.335, 0.005, -0.13], [0.342, 0.013, -0.185], [0.352, 0.04, -0.225], [0.362, 0.068, -0.236]], 0.0085, 32, 12), chrome);

  // La cápsula, y delante la aguja en su soporte de color.
  add(head, sideCut([[0.19, -0.014], [0.45, -0.014], [0.45, -0.07], [0.405, -0.105], [0.33, -0.142], [0.2, -0.142], [0.19, -0.13]], 0.158, 0.008), plastic);
  const holder = add(head, sideCut([[0.464, -0.056], [0.464, -0.1], [0.436, -0.148], [0.3, -0.168], [0.262, -0.138], [0.33, -0.136], [0.4, -0.1], [0.442, -0.07], [0.442, -0.056]], 0.136, 0.009), stylusPlastic);
  holder.castShadow = false;
  const from = new THREE.Vector3(0.33, -0.162, 0);
  const to = new THREE.Vector3(REACH + 0.004, TIP_Y + 0.0135, 0);
  const cantilever = new THREE.CylinderGeometry(0.0036, 0.0055, from.distanceTo(to), 10);
  cantilever.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), to.clone().sub(from).normalize()));
  add(head, cantilever, chrome, (from.x + to.x) / 2, (from.y + to.y) / 2, 0);
  const diamond = new THREE.ConeGeometry(0.0048, 0.015, 10);
  diamond.rotateX(Math.PI);
  add(head, diamond, chrome, REACH, TIP_Y + 0.0075, 0);

  // Los cuatro cables, con los colores de siempre.
  for (const [z, color] of [[-0.045, 0xd8dcdc], [-0.015, 0x3f74c8], [0.015, 0xc8402f], [0.045, 0x3c9256]] as const) {
    const cable = keep(new THREE.MeshStandardMaterial({ color, roughness: 0.55 }));
    add(head, wire([[0.052, -0.018, z * 0.4], [0.09, -0.044, z * 0.7], [0.14, -0.08, z], [0.194, -0.078, z]], 0.0062, 18, 8), cable);
  }

  // ── El apoyo donde descansa, a la altura justa del brazo levantado ──
  const restAt = 0.89;
  const restYaw = armYawForRadius(REST_R);
  const rest = new THREE.Group();
  rest.position.set(PIVOT_X + Math.cos(restYaw) * restAt, PLINTH_TOP, PIVOT_Z - Math.sin(restYaw) * restAt);
  rest.rotation.y = restYaw;
  scene.add(rest);
  const cradleY = AXIS_Y - PLINTH_TOP + Math.sin(LIFT_PITCH) * restAt;
  add(rest, turned([[0.062, 0], [0.062, 0.012], [0.054, 0.02], [0.024, 0.026], [0.02, 0.04], [0.02, cradleY - 0.05]], 36), satin);
  const clip = new THREE.TorusGeometry(0.047, 0.0115, 12, 30, Math.PI * 1.16);
  clip.rotateZ(Math.PI - Math.PI * 0.08);
  clip.rotateY(Math.PI / 2);
  add(rest, clip, rubber, 0, cradleY, 0);

  // ── La palanca que lo levanta, y el puente que lo sostiene ──
  const bridge = new THREE.Group();
  bridge.position.set(PIVOT_X, 0, PIVOT_Z);
  scene.add(bridge);
  const bed = new THREE.TorusGeometry(0.34, 0.0115, 10, 40, 0.86);
  bed.rotateX(-Math.PI / 2);
  bed.rotateY(armYawForRadius(1) - 0.43);
  const bedMesh = add(bridge, bed, rubber);
  const bedAngle = armYawForRadius(1.72);
  add(bridge, new THREE.CylinderGeometry(0.014, 0.014, 0.23, 16), chrome, Math.cos(bedAngle) * 0.34, PLINTH_TOP + 0.15, -Math.sin(bedAngle) * 0.34);
  const lever = new THREE.Group();
  lever.position.set(0.36, PLINTH_TOP + 0.1, 0.02);
  bridge.add(lever);
  add(bridge, turned([[0.036, 0], [0.036, 0.075], [0.028, 0.083], [0, 0.083]], 28), black, 0.36, PLINTH_TOP + 0.03, 0.02);
  add(lever, wire([[0, 0, 0], [0.02, 0.02, 0.09], [0.03, 0.04, 0.2]], 0.0095, 20, 12), chrome);
  const tip = new THREE.CapsuleGeometry(0.017, 0.06, 6, 16);
  tip.rotateX(Math.PI / 2 - 0.2);
  add(lever, tip, rubber, 0.032, 0.046, 0.225);

  return {
    pose(yaw, pitch) {
      yawGroup.rotation.y = yaw;
      pitchGroup.rotation.z = pitch;
      const share = pitch / LIFT_PITCH;
      bedMesh.position.y = AXIS_Y - 0.052 + Math.sin(pitch) * 0.34 - (1 - share) * 0.012;
      lever.rotation.x = -0.34 * share;
    },
    tint: (accent) => void stylusPlastic.color.set(accent),
  };
}
