import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import {
  CAMERA_PRESETS,
  FOOT_H,
  IDLE_ZOOM,
  LABEL_R_LP,
  LABEL_R_SHELLAC,
  LIFT_PITCH,
  PLATTER_R,
  PLINTH_D,
  PLINTH_H,
  PLINTH_TOP,
  PLINTH_W,
  RPM_33,
  RPM_78,
  SLEEVE_ENTER_BACK_POSE,
  SLEEVE_EXIT_POSE,
  SLEEVE_SLOTS,
  SPINDLE_X,
  SPINDLE_Z,
  VINYL_H,
  VINYL_R,
  VINYL_TOP_Y,
  WELL_R,
  armYawForProgress,
  progressFromLocalPoint,
  rpmToRadPerSec,
  sleeveSlotPose,
  stepMotor,
  type CameraPresetId,
  type SleeveSlotPose,
} from '@/lib/turntableMath';
import { countryByCode } from '@/data/countries';
import { reducedMotion } from '@/lib/motion';
import type { DiscCentre } from '@/lib/discCentre';
import type { TabletopFinish } from '@/stores/settings';
import {
  createCardboardMaps,
  createPlinthSurface,
  createStrobeEdgeTexture,
  createStudioEnv,
  drawCartographicScreen,
  drawFallbackArt,
  lettersFor,
  loadArtCanvas,
  printLabel,
  resolveFinish,
  sampleSpineColor,
  type ResolvedFinish,
} from './materials';
import { buildArm } from './arm';
import { turned } from './parts';
import { buildRecord, HOLE_R } from './record';

export interface SleeveSlotData {
  id: string;
  title: string;
  artist: string;
  src?: string;
  videoId?: string;
  queueIndex?: number;
}

export interface TurntableSceneProps {
  pieceKey: string;
  kind: 'song' | 'radio' | 'archive';
  art?: 'label' | 'cover';
  playing: boolean;
  progress: number;
  src?: string;
  videoId?: string;
  title: string;
  artist?: string;
  year?: string;
  countryCode?: string;
  discCentre?: DiscCentre | null;
  accentHex: string;
  light: boolean;
  finish: TabletopFinish;
  view: CameraPresetId;
  idle: boolean;
  seekable: boolean;
  sleeves: SleeveSlotData[];
}

export interface TurntableCallbacks {
  onToggle(): void;
  onSeek(progress: number): void;
  onOpenGlobe(countryCode: string): void;
  onSelectQueue(queueIndex: number): void;
  onOpenSleeve(): void;
  onHoverChange(label: string | null): void;
}

export interface TurntableEngine {
  update(props: TurntableSceneProps): void;
  setProgress(progress: number): void;
  dispose(): void;
}

function roundedRectShape(w: number, h: number, r: number): THREE.Shape {
  const shape = new THREE.Shape();
  const hw = w / 2;
  const hh = h / 2;
  shape.moveTo(-hw + r, -hh);
  shape.lineTo(hw - r, -hh);
  shape.quadraticCurveTo(hw, -hh, hw, -hh + r);
  shape.lineTo(hw, hh - r);
  shape.quadraticCurveTo(hw, hh, hw - r, hh);
  shape.lineTo(-hw + r, hh);
  shape.quadraticCurveTo(-hw, hh, -hw, hh - r);
  shape.lineTo(-hw, -hh + r);
  shape.quadraticCurveTo(-hw, -hh, -hw + r, -hh);
  return shape;
}

/** Construye y anima el tocadiscos 3D («Estudio Cartográfico») con Three.js puro. */
export function mountTurntableScene(
  container: HTMLElement,
  initial: TurntableSceneProps,
  callbacks: TurntableCallbacks,
): TurntableEngine {
  const renderer = new THREE.WebGLRenderer({
    antialias: true,
    alpha: true,
    powerPreference: 'high-performance',
    preserveDrawingBuffer: true,
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = initial.light ? 1.08 : 1.04;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  // Un disco que gira no cambia de sombra: solo se recalculan cuando se mueve el brazo o una funda.
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.needsUpdate = true;
  renderer.domElement.style.display = 'block';
  renderer.domElement.style.width = '100%';
  renderer.domElement.style.height = '100%';
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const preset0 = CAMERA_PRESETS[initial.view];
  const camera = new THREE.PerspectiveCamera(preset0.fov, 1, 0.1, 40);
  camera.position.set(...preset0.position);

  const currentCamPos = new THREE.Vector3(...preset0.position);
  const currentTarget = new THREE.Vector3(...preset0.target);
  const desiredCamPos = new THREE.Vector3(...preset0.position);
  const desiredTarget = new THREE.Vector3(...preset0.target);
  let desiredFov = preset0.fov;

  let props = { ...initial };
  let liveProgress = initial.progress;
  let activeFinish: ResolvedFinish = resolveFinish(initial.finish, initial.light);
  let activeLight = initial.light;
  let activeShellac = initial.art === 'label';

  // ── Entorno y luces de estudio ──
  // El metal y el vinilo reflejan siempre un estudio oscuro con ventanas de luz: en una sala blanca, el cromo
  // se vuelve yeso y el disco, gris. Lo demás sigue la luz del tema.
  const studio = createStudioEnv(renderer, false);
  let day = initial.light ? createStudioEnv(renderer, true) : undefined;
  scene.environment = (day ?? studio).envMap;

  const hemi = new THREE.HemisphereLight(initial.light ? 0xf8fafc : 0xdde8f2, initial.light ? 0xbec6cc : 0x161c22, initial.light ? 0.9 : 0.45);
  scene.add(hemi);

  const keyLight = new THREE.DirectionalLight(initial.light ? 0xffffff : 0xf4f7fb, initial.light ? 2.1 : 2.6);
  keyLight.position.set(-4.2, 6.8, 3.8);
  keyLight.castShadow = true;
  keyLight.shadow.mapSize.set(2048, 2048);
  keyLight.shadow.camera.near = 1;
  keyLight.shadow.camera.far = 18;
  const sc = 3.7;
  keyLight.shadow.camera.left = -sc;
  keyLight.shadow.camera.right = sc;
  keyLight.shadow.camera.top = sc;
  keyLight.shadow.camera.bottom = -sc;
  keyLight.shadow.bias = -0.0004;
  keyLight.shadow.normalBias = 0.015;
  keyLight.shadow.radius = 5;
  scene.add(keyLight);

  const rimLight = new THREE.DirectionalLight(0xc2dcf2, initial.light ? 0.75 : 1.05);
  rimLight.position.set(4.5, 4.0, -4.4);
  scene.add(rimLight);

  // Sombra de contacto invisible sobre el fondo real de la página (`--paper`).
  const floorGeo = new THREE.PlaneGeometry(18, 18);
  const floorMat = new THREE.ShadowMaterial({ opacity: initial.light ? 0.19 : 0.48 });
  const floor = new THREE.Mesh(floorGeo, floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = 0;
  floor.receiveShadow = true;
  scene.add(floor);

  const disposables: Array<{ dispose: () => void }> = [floorGeo, floorMat];
  const track = <T extends { dispose: () => void }>(item: T): T => {
    disposables.push(item);
    return item;
  };

  // ── Plinto CNC con bisel y 4 pies de aislamiento ──
  const plinthShape = roundedRectShape(PLINTH_W, PLINTH_D, 0.22);
  const plinthGeo = track(new THREE.ExtrudeGeometry(plinthShape, {
    depth: PLINTH_H - 0.05,
    bevelEnabled: true,
    bevelThickness: 0.025,
    bevelSize: 0.025,
    bevelSegments: 4,
    curveSegments: 20,
  }));
  plinthGeo.rotateX(-Math.PI / 2);
  plinthGeo.translate(0, FOOT_H + 0.025, 0);

  let plinthSurface = createPlinthSurface(activeFinish);
  const plinthMat = track(new THREE.MeshStandardMaterial({
    color: plinthSurface.color,
    map: plinthSurface.map,
    roughnessMap: plinthSurface.roughnessMap,
    metalness: plinthSurface.metalness,
    roughness: plinthSurface.roughness,
  }));
  const plinthMesh = new THREE.Mesh(plinthGeo, plinthMat);
  plinthMesh.castShadow = true;
  plinthMesh.receiveShadow = true;
  scene.add(plinthMesh);

  // Filo superior de biselado para realzar el contorno metálico.
  const footMetalGeo = track(new THREE.CylinderGeometry(0.24, 0.26, FOOT_H * 0.72, 32));
  const footRubberGeo = track(new THREE.CylinderGeometry(0.21, 0.22, FOOT_H * 0.34, 32));
  const footMetalMat = track(new THREE.MeshStandardMaterial({ color: 0x9aa2a8, metalness: 0.88, roughness: 0.26 }));
  const footRubberMat = track(new THREE.MeshStandardMaterial({ color: 0x15181c, metalness: 0.08, roughness: 0.86 }));
  const footOffsets: Array<[number, number]> = [
    [-PLINTH_W / 2 + 0.44, -PLINTH_D / 2 + 0.42],
    [PLINTH_W / 2 - 0.44, -PLINTH_D / 2 + 0.42],
    [-PLINTH_W / 2 + 0.44, PLINTH_D / 2 - 0.42],
    [PLINTH_W / 2 - 0.44, PLINTH_D / 2 - 0.42],
  ];
  for (const [fx, fz] of footOffsets) {
    const fm = new THREE.Mesh(footMetalGeo, footMetalMat);
    fm.position.set(fx, FOOT_H * 0.64, fz);
    fm.castShadow = true;
    fm.receiveShadow = true;
    scene.add(fm);

    const fr = new THREE.Mesh(footRubberGeo, footRubberMat);
    fr.position.set(fx, FOOT_H * 0.17, fz);
    fr.castShadow = true;
    scene.add(fr);
  }

  // Pozo oscuro circular fresado bajo el plato.
  const wellMat = track(new THREE.MeshStandardMaterial({ color: 0x090c0f, metalness: 0.25, roughness: 0.72 }));
  const wellRingGeo = track(new THREE.RingGeometry(PLATTER_R - 0.02, WELL_R, 96));
  const wellRing = new THREE.Mesh(wellRingGeo, wellMat);
  wellRing.rotation.x = -Math.PI / 2;
  wellRing.position.set(SPINDLE_X, PLINTH_TOP + 0.002, SPINDLE_Z);
  wellRing.receiveShadow = true;
  scene.add(wellRing);

  const wellTrimGeo = track(new THREE.TorusGeometry(WELL_R, 0.012, 12, 128));
  const brushedMetalMat = track(new THREE.MeshStandardMaterial({ color: 0xd0d6db, metalness: 0.94, roughness: 0.24, envMap: studio.envMap }));
  const wellTrim = new THREE.Mesh(wellTrimGeo, brushedMetalMat);
  wellTrim.rotation.x = Math.PI / 2;
  wellTrim.position.set(SPINDLE_X, PLINTH_TOP + 0.004, SPINDLE_Z);
  scene.add(wellTrim);

  // ── Grupo giratorio: Plato + Vinilo/Goma laca + Etiqueta ──
  const platterGroup = new THREE.Group();
  platterGroup.position.set(SPINDLE_X, PLINTH_TOP, SPINDLE_Z);
  scene.add(platterGroup);

  let strobeTex = createStrobeEdgeTexture(initial.light);
  const platterEdgeMat = track(new THREE.MeshStandardMaterial({ map: strobeTex, metalness: 0.55, roughness: 0.36 }));
  const rimMat = track(new THREE.MeshStandardMaterial({ color: 0xbfc5ca, metalness: 1, roughness: 0.26, envMap: studio.envMap }));
  const matMat = track(new THREE.MeshStandardMaterial({ color: 0x0d0f11, metalness: 0, roughness: 0.93 }));
  const put = (geometry: THREE.BufferGeometry, material: THREE.Material) => {
    const mesh = new THREE.Mesh(track(geometry), material);
    mesh.castShadow = mesh.receiveShadow = true;
    platterGroup.add(mesh);
  };
  // Un plato de aluminio torneado, con los puntos en el canto y una esterilla de goma donde apoya el disco.
  put(turned([[PLATTER_R, 0.052], [PLATTER_R - 0.004, 0.06], [PLATTER_R - 0.014, 0.068], [PLATTER_R - 0.07, 0.068], [0.1, 0.068]], 160), rimMat);
  const edge = new THREE.CylinderGeometry(PLATTER_R, PLATTER_R, 0.072, 160, 1, true);
  edge.translate(0, 0.016, 0);
  put(edge, platterEdgeMat);
  put(turned([[1.512, 0.068], [1.512, 0.074], [1.507, 0.079], [0.04, 0.079]], 128), matMat);

  const maxAniso = renderer.capabilities.getMaxAnisotropy();
  const pressing = buildRecord(activeShellac, studio.envMap, maxAniso, track);
  const vinylMesh = pressing.mesh;
  vinylMesh.position.y = 0.08;
  platterGroup.add(vinylMesh);

  // Etiqueta central impresa de alta resolución (1024×1024) o foto de disco 78 RPM.
  const labelCanvas = document.createElement('canvas');
  labelCanvas.width = labelCanvas.height = 1024;
  const labelTex = track(new THREE.CanvasTexture(labelCanvas));
  labelTex.colorSpace = THREE.SRGBColorSpace;
  labelTex.anisotropy = Math.min(16, maxAniso);

  const labelMat = track(new THREE.MeshStandardMaterial({
    map: labelTex,
    roughness: 0.74,
    metalness: 0.03,
  }));
  const labelGeoLP = track(new THREE.RingGeometry(HOLE_R, LABEL_R_LP, 128));
  const labelGeoShellac = track(new THREE.CircleGeometry(LABEL_R_SHELLAC, 128));
  const labelMesh = new THREE.Mesh(activeShellac ? labelGeoShellac : labelGeoLP, labelMat);
  labelMesh.rotation.x = -Math.PI / 2;
  labelMesh.position.y = 0.08 + VINYL_H * 1.07 + 0.001;
  labelMesh.receiveShadow = true;
  labelMesh.name = 'vinyl-label';
  platterGroup.add(labelMesh);

  // El eje, que asoma por el agujero. La foto de una etiqueta ya trae el suyo.
  const spindle = new THREE.Mesh(track(turned([[0.036, 0], [0.036, 0.128], [0.033, 0.14], [0.026, 0.151], [0.014, 0.158], [0, 0.16]], 40)), brushedMetalMat);
  spindle.position.set(SPINDLE_X, PLINTH_TOP + 0.06, SPINDLE_Z);
  spindle.castShadow = true;
  spindle.visible = !activeShellac;
  scene.add(spindle);

  // ── Visor cartográfico fresado + botón Start/Stop + LED ──
  const screenW = 0.96;
  const screenD = 0.6;
  const screenX = 1.6;
  const screenZ = 0.88;

  const bezelGeo = track(new THREE.BoxGeometry(screenW + 0.09, 0.028, screenD + 0.09));
  const bezelMat = track(new THREE.MeshStandardMaterial({ color: 0x0e1216, metalness: 0.65, roughness: 0.35 }));
  const bezel = new THREE.Mesh(bezelGeo, bezelMat);
  bezel.position.set(screenX, PLINTH_TOP + 0.004, screenZ);
  bezel.receiveShadow = true;
  scene.add(bezel);

  const screenCanvas = document.createElement('canvas');
  screenCanvas.width = 512;
  screenCanvas.height = 320;
  drawCartographicScreen(screenCanvas, {
    countryCode: initial.countryCode,
    kind: initial.kind,
    art: initial.art,
    playing: initial.playing,
    accentHex: initial.accentHex,
    year: initial.year,
  });
  const screenTex = track(new THREE.CanvasTexture(screenCanvas));
  screenTex.colorSpace = THREE.SRGBColorSpace;
  screenTex.anisotropy = 8;

  const screenGeo = track(new THREE.PlaneGeometry(screenW, screenD));
  const screenMat = track(new THREE.MeshBasicMaterial({ map: screenTex }));
  const screenMesh = new THREE.Mesh(screenGeo, screenMat);
  screenMesh.rotation.x = -Math.PI / 2;
  screenMesh.position.set(screenX, PLINTH_TOP + 0.019, screenZ);
  screenMesh.name = 'cartographic-screen';
  scene.add(screenMesh);

  const glassGeo = track(new THREE.PlaneGeometry(screenW + 0.01, screenD + 0.01));
  const glassMat = track(new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    transparent: true,
    opacity: 0.08,
    roughness: 0.08,
    metalness: 0.1,
    clearcoat: 1,
    clearcoatRoughness: 0.06,
  }));
  const glassMesh = new THREE.Mesh(glassGeo, glassMat);
  glassMesh.rotation.x = -Math.PI / 2;
  glassMesh.position.set(screenX, PLINTH_TOP + 0.022, screenZ);
  scene.add(glassMesh);

  // Botón mecánico fresado Start/Stop.
  const buttonRingGeo = track(new THREE.TorusGeometry(0.145, 0.014, 12, 48));
  const buttonRing = new THREE.Mesh(buttonRingGeo, bezelMat);
  buttonRing.rotation.x = Math.PI / 2;
  buttonRing.position.set(1.91, PLINTH_TOP + 0.008, 1.46);
  scene.add(buttonRing);

  const buttonCapGeo = track(new THREE.CylinderGeometry(0.132, 0.138, 0.06, 48));
  const buttonCapMat = track(new THREE.MeshStandardMaterial({ color: 0xc8cfd4, metalness: 0.9, roughness: 0.28 }));
  const buttonCap = new THREE.Mesh(buttonCapGeo, buttonCapMat);
  buttonCap.position.set(1.91, PLINTH_TOP + 0.028, 1.46);
  buttonCap.castShadow = true;
  buttonCap.receiveShadow = true;
  buttonCap.name = 'start-stop-button';
  scene.add(buttonCap);

  // Micro-LED de estado en `--accent`.
  const ledGeo = track(new THREE.SphereGeometry(0.026, 20, 20));
  const ledMat = track(new THREE.MeshStandardMaterial({
    color: new THREE.Color(initial.accentHex),
    emissive: new THREE.Color(initial.accentHex),
    emissiveIntensity: initial.playing ? 2.2 : 0.28,
    roughness: 0.2,
  }));
  const ledMesh = new THREE.Mesh(ledGeo, ledMat);
  ledMesh.position.set(1.56, PLINTH_TOP + 0.006, 1.46);
  scene.add(ledMesh);

  const ledGlow = new THREE.PointLight(new THREE.Color(initial.accentHex), initial.playing ? 0.08 : 0.01, 0.55, 2);
  ledGlow.position.set(1.56, PLINTH_TOP + 0.05, 1.46);
  scene.add(ledGlow);

  // ── Brazo ──
  const arm = buildArm(scene, studio.envMap, track);
  arm.tint(initial.accentHex);
  let armYaw = armYawForProgress(initial.progress, initial.playing);
  let armPitch = initial.playing ? 0 : LIFT_PITCH;
  arm.pose(armYaw, armPitch);

  // ── Estante físico 3D de cola («A continuación») con pool animado por id ──
  const railGroup = new THREE.Group();
  railGroup.position.set(0.12, 0, -2.42);
  const shelfX = 0.02;
  scene.add(railGroup);

  const shelfBaseGeo = track(new RoundedBoxGeometry(2.9, 0.08, 0.98, 3, 0.02));
  const shelfMat = track(new THREE.MeshStandardMaterial({ color: 0x161c21, metalness: 0.68, roughness: 0.38 }));
  const shelfBase = new THREE.Mesh(shelfBaseGeo, shelfMat);
  shelfBase.position.set(shelfX, 0.04, 0);
  shelfBase.castShadow = true;
  shelfBase.receiveShadow = true;
  railGroup.add(shelfBase);

  const shelfLipGeo = track(new RoundedBoxGeometry(2.9, 0.13, 0.055, 3, 0.02));
  const shelfLip = new THREE.Mesh(shelfLipGeo, shelfMat);
  shelfLip.position.set(shelfX, 0.085, 0.46);
  shelfLip.castShadow = true;
  railGroup.add(shelfLip);

  const shelfBackGeo = track(new RoundedBoxGeometry(2.9, 0.24, 0.05, 3, 0.02));
  const shelfBack = new THREE.Mesh(shelfBackGeo, shelfMat);
  shelfBack.position.set(shelfX, 0.14, -0.465);
  shelfBack.castShadow = true;
  railGroup.add(shelfBack);

  const cardboardMaps = createCardboardMaps(maxAniso);
  // Cartón doble, de canto redondeado: un filo perfecto no coge luz y parece papel pegado.
  const sleeveCardGeo = track(new RoundedBoxGeometry(1.8, 1.8, 0.044, 4, 0.013));

  interface SleeveActor {
    key: string;
    group: THREE.Group;
    hitMesh: THREE.Mesh;
    canvas: HTMLCanvasElement;
    texture: THREE.CanvasTexture;
    frontMat: THREE.MeshStandardMaterial;
    spineMat: THREE.MeshStandardMaterial;
    backMat: THREE.MeshStandardMaterial;
    /** El disco de dentro, que asoma al señalar la funda. */
    disc: THREE.Mesh;
    targetPose: SleeveSlotPose;
    currentShade: number;
    targetShade: number;
    opacity: number;
    targetOpacity: number;
    slotIndex: number;
    data?: SleeveSlotData;
    exiting: boolean;
    hoverLift: number;
  }

  const MAX_ACTORS = SLEEVE_SLOTS + 2;
  const sleeveActors: SleeveActor[] = [];
  for (let i = 0; i < MAX_ACTORS; i++) {
    const group = new THREE.Group();
    group.visible = false;

    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1024;
    drawFallbackArt(canvas, '', String(i));
    const tex = track(new THREE.CanvasTexture(canvas));
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = Math.min(8, maxAniso);

    const frontMat = track(new THREE.MeshPhysicalMaterial({
      map: tex,
      envMap: studio.envMap,
      envMapIntensity: 0.6,
      bumpMap: cardboardMaps.bumpMap,
      bumpScale: 1.6,
      roughnessMap: cardboardMaps.roughnessMap,
      roughness: 0.78,
      metalness: 0,
      // El barniz del impreso: un brillo ancho y tenue que no tapa la portada.
      clearcoat: 0.22,
      clearcoatRoughness: 0.42,
      transparent: true,
      opacity: 1,
    }));
    const spineMat = track(new THREE.MeshStandardMaterial({
      color: 0x22282e,
      roughness: 0.82,
      metalness: 0.02,
      transparent: true,
      opacity: 1,
    }));
    const backMat = track(new THREE.MeshStandardMaterial({
      color: 0x161a1e,
      roughness: 0.9,
      metalness: 0.01,
      transparent: true,
      opacity: 1,
    }));

    // Cara +X (boca derecha abierta), -X (lomo izquierdo tintado), ±Y (bordes), +Z (portada), -Z (contraportada).
    const hitMesh = new THREE.Mesh(sleeveCardGeo, [
      spineMat, spineMat, spineMat, spineMat, frontMat, backMat,
    ]);
    hitMesh.castShadow = true;
    hitMesh.receiveShadow = true;
    hitMesh.name = `sleeve-actor-${i}`;
    group.add(hitMesh);

    // El mismo disco del plato, a la escala de la funda y de cara a quien mira.
    const disc = new THREE.Mesh(vinylMesh.geometry, vinylMesh.material);
    disc.scale.setScalar(0.86 / VINYL_R);
    disc.rotation.x = Math.PI / 2;
    disc.visible = false;
    group.add(disc);
    // Nadie apoya las fundas a escuadra.
    group.rotation.z = [0.004, -0.009, 0.007, -0.005, 0.01, -0.004][i % 6];

    railGroup.add(group);
    const pose0 = sleeveSlotPose(Math.min(i, SLEEVE_SLOTS - 1));
    sleeveActors.push({
      key: '',
      group,
      hitMesh,
      canvas,
      texture: tex,
      frontMat,
      spineMat,
      backMat,
      disc,
      targetPose: { ...pose0 },
      currentShade: pose0.shade,
      targetShade: pose0.shade,
      opacity: 0,
      targetOpacity: 0,
      slotIndex: -1,
      exiting: false,
      hoverLift: 0,
    });
  }

  /** Compensa la luz de cada tema: la portada de delante se ve con los colores de la imagen, ni pálida ni quemada. */
  const coverTone = () => (activeLight ? 0.83 : 1);

  const placeActorImmediate = (actor: SleeveActor, pose: SleeveSlotPose) => {
    actor.group.position.set(pose.x, pose.y, pose.z);
    actor.group.rotation.x = pose.rotX;
    actor.group.scale.setScalar(pose.scale);
    actor.currentShade = pose.shade;
    actor.frontMat.color.setScalar(pose.shade * coverTone());
    actor.spineMat.color.multiplyScalar(1);
  };

  // ── Gestión de texturas dinámicas ──
  let artAbort: AbortController | null = null;
  let loadedLabelKey = '';

  const applyShellacMaterial = (nextShellac: boolean) => {
    if (nextShellac === activeShellac) return;
    activeShellac = nextShellac;
    pressing.press(nextShellac);
    labelMesh.geometry = nextShellac ? labelGeoShellac : labelGeoLP;
    spindle.visible = !nextShellac;
  };

  const paintLabelCanvas = (canvas: HTMLCanvasElement) => {
    const ctx = labelCanvas.getContext('2d')!;
    ctx.clearRect(0, 0, 1024, 1024);
    ctx.drawImage(canvas, 0, 0, 1024, 1024);
    labelTex.needsUpdate = true;
  };

  const refreshLabel = (p: TurntableSceneProps) => {
    const key = `${p.title}|${p.artist ?? ''}|${p.year ?? ''}|${p.countryCode ?? ''}|${p.src ?? ''}|${p.videoId ?? ''}|${p.art ?? ''}|${p.discCentre?.x ?? ''}|${p.discCentre?.y ?? ''}|${p.kind}`;
    if (key === loadedLabelKey) return;
    loadedLabelKey = key;
    artAbort?.abort();
    const ctrl = new AbortController();
    artAbort = ctrl;
    const photo = p.art === 'label';
    const cover = loadArtCanvas(1024, {
      src: p.src,
      videoId: p.videoId,
      title: p.title,
      circular: photo,
      contain: p.kind === 'radio',
      centre: photo ? p.discCentre : null,
      signal: ctrl.signal,
    });
    void Promise.all([cover, lettersFor(`${p.title} ${p.artist ?? ''}`)]).then(([canvas]) => {
      if (ctrl.signal.aborted) return;
      if (photo || p.kind === 'radio') paintLabelCanvas(canvas);
      else {
        // Una portada no se recorta en círculo: la galleta se imprime, con sus colores.
        printLabel(labelCanvas, canvas, { title: p.title, artist: p.artist ?? '', code: p.countryCode, year: p.year, place: countryByCode(p.countryCode)?.name ?? '' });
        labelTex.needsUpdate = true;
      }
    });
  };

  const paintSleeveActor = (actor: SleeveActor, item: SleeveSlotData) => {
    const key = `${item.id}|${item.src ?? ''}|${item.videoId ?? ''}`;
    if (actor.key === key) return;
    actor.key = key;
    void loadArtCanvas(1024, { src: item.src, videoId: item.videoId, title: item.title }).then((canvas) => {
      if (actor.key !== key) return;
      const ctx = actor.canvas.getContext('2d')!;
      ctx.clearRect(0, 0, 1024, 1024);
      ctx.drawImage(canvas, 0, 0, 1024, 1024);
      actor.texture.needsUpdate = true;
      actor.spineMat.color.set(sampleSpineColor(canvas));
    });
  };

  const refreshSleeves = (list: SleeveSlotData[]) => {
    const showRail = list.length > 0 && props.art !== 'label';
    railGroup.visible = showRail;
    renderer.shadowMap.needsUpdate = true;
    if (!showRail) {
      for (const a of sleeveActors) {
        a.group.visible = false;
        a.slotIndex = -1;
        a.targetOpacity = 0;
        a.opacity = 0;
      }
      return;
    }

    const wanted = list.slice(0, SLEEVE_SLOTS);
    const wantedIds = new Set(wanted.map((item) => item.id));
    const still = reducedMotion();

    // Los actores que ya no están en los 4 visibles salen suavemente por la izquierda-frente.
    for (const actor of sleeveActors) {
      if (actor.data && !wantedIds.has(actor.data.id) && actor.targetOpacity > 0) {
        if (still) {
          actor.group.visible = false;
          actor.opacity = 0;
          actor.targetOpacity = 0;
          actor.data = undefined;
          actor.slotIndex = -1;
          actor.exiting = false;
        } else {
          actor.exiting = true;
          actor.slotIndex = -1;
          actor.targetPose = { ...SLEEVE_EXIT_POSE };
          actor.targetOpacity = 0;
          actor.targetShade = SLEEVE_EXIT_POSE.shade;
        }
      }
    }

    // Reutiliza el actor exacto de cada id para que la funda de atrás avance físicamente al frente.
    for (let i = 0; i < wanted.length; i++) {
      const item = wanted[i];
      const pose = sleeveSlotPose(i);
      let actor = sleeveActors.find((a) => a.data?.id === item.id);
      const isNew = !actor;

      if (!actor) {
        actor = sleeveActors.find((a) => !a.group.visible && !a.exiting)
          ?? sleeveActors.find((a) => a.exiting)
          ?? sleeveActors[i];
        actor.exiting = false;
        actor.data = item;
        actor.key = '';
        paintSleeveActor(actor, item);
        if (still) {
          placeActorImmediate(actor, pose);
          actor.opacity = 1;
        } else {
          const entry = i === 0 ? pose : SLEEVE_ENTER_BACK_POSE;
          placeActorImmediate(actor, entry);
          actor.opacity = 0;
        }
      } else {
        actor.exiting = false;
        actor.data = item;
        paintSleeveActor(actor, item);
      }

      actor.slotIndex = i;
      actor.targetPose = { ...pose };
      actor.targetShade = pose.shade;
      actor.targetOpacity = 1;
      actor.group.visible = true;
      if (isNew && still) {
        actor.frontMat.opacity = 1;
        actor.spineMat.opacity = 1;
        actor.backMat.opacity = 1;
      }
    }
  };

  const refreshScreen = (p: TurntableSceneProps) => {
    drawCartographicScreen(screenCanvas, {
      countryCode: p.countryCode,
      kind: p.kind,
      art: p.art,
      playing: p.playing,
      accentHex: p.accentHex,
      year: p.year,
      now: new Date(),
    });
    screenTex.needsUpdate = true;
  };

  const refreshThemeAndFinish = (nextLight: boolean, nextFinish: TabletopFinish) => {
    const resolved = resolveFinish(nextFinish, nextLight);
    if (nextLight !== activeLight) {
      activeLight = nextLight;
      if (nextLight) day ??= createStudioEnv(renderer, true);
      scene.environment = (nextLight && day ? day : studio).envMap;
      renderer.toneMappingExposure = nextLight ? 1.08 : 1.04;
      hemi.color.setHex(nextLight ? 0xf8fafc : 0xdde8f2);
      hemi.groundColor.setHex(nextLight ? 0xbec6cc : 0x161c22);
      hemi.intensity = nextLight ? 0.9 : 0.45;
      keyLight.intensity = nextLight ? 2.1 : 2.6;
      rimLight.intensity = nextLight ? 0.75 : 1.05;
      floorMat.opacity = nextLight ? 0.19 : 0.48;
      strobeTex.dispose();
      strobeTex = createStrobeEdgeTexture(nextLight);
      platterEdgeMat.map = strobeTex;
      platterEdgeMat.needsUpdate = true;
      shelfMat.color.setHex(nextLight ? 0xcfd4d8 : 0x161c21);
      shelfMat.metalness = nextLight ? 0.72 : 0.65;
    }
    if (resolved !== activeFinish) {
      activeFinish = resolved;
      plinthSurface.dispose();
      plinthSurface = createPlinthSurface(resolved);
      plinthMat.color.setHex(plinthSurface.color);
      plinthMat.map = plinthSurface.map;
      plinthMat.roughnessMap = plinthSurface.roughnessMap;
      plinthMat.metalness = plinthSurface.metalness;
      plinthMat.roughness = plinthSurface.roughness;
      plinthMat.needsUpdate = true;
    }
  };

  const applyCameraGoal = (p: TurntableSceneProps) => {
    const preset = CAMERA_PRESETS[p.view];
    desiredTarget.set(...preset.target);
    desiredFov = preset.fov;
    if (p.idle && p.view === 'desk' && !reducedMotion()) {
      const dir = new THREE.Vector3(...preset.position).sub(desiredTarget).multiplyScalar(IDLE_ZOOM);
      desiredCamPos.copy(desiredTarget).add(dir);
    } else {
      desiredCamPos.set(...preset.position);
    }
  };

  refreshLabel(initial);
  refreshSleeves(initial.sleeves);
  applyCameraGoal(initial);

  // ── Raycasting e interacciones físicas ──
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  const vinylPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -VINYL_TOP_Y);
  const hitPoint = new THREE.Vector3();

  let draggingSeek = false;
  let dragProgress = liveProgress;
  let hoveredSleeve: number | null = null;
  let pointerX = 0;
  let pointerY = 0;
  let buttonPress = 0;

  const setPointerNDC = (e: PointerEvent) => {
    const rect = renderer.domElement.getBoundingClientRect();
    pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
  };

  const seekProgressFromEvent = (e: PointerEvent): number | null => {
    setPointerNDC(e);
    raycaster.setFromCamera(pointer, camera);
    if (!raycaster.ray.intersectPlane(vinylPlane, hitPoint)) return null;
    return progressFromLocalPoint(hitPoint.x - SPINDLE_X, hitPoint.z - SPINDLE_Z);
  };

  const hitTargets = () => {
    const visibleSleeves = railGroup.visible
      ? sleeveActors.filter((a) => a.group.visible && !a.exiting && a.slotIndex >= 0).map((a) => a.hitMesh)
      : [];
    return [buttonCap, screenMesh, vinylMesh, labelMesh, ...visibleSleeves];
  };

  const findActorByHit = (hit: THREE.Object3D | undefined) =>
    hit ? sleeveActors.find((a) => a.hitMesh === hit && !a.exiting && a.slotIndex >= 0) : undefined;

  const onPointerMove = (e: PointerEvent) => {
    const rect = renderer.domElement.getBoundingClientRect();
    pointerX = ((e.clientX - rect.left) / Math.max(1, rect.width) - 0.5) * 2;
    pointerY = ((e.clientY - rect.top) / Math.max(1, rect.height) - 0.5) * 2;

    if (draggingSeek) {
      const p = seekProgressFromEvent(e);
      if (p !== null) dragProgress = p;
      renderer.domElement.style.cursor = 'grabbing';
      return;
    }

    setPointerNDC(e);
    raycaster.setFromCamera(pointer, camera);
    const hits = raycaster.intersectObjects(hitTargets(), false);
    const hit = hits[0]?.object;

    let nextSleeve: number | null = null;
    let label: string | null = null;
    let cursor = 'default';
    const hitActor = findActorByHit(hit);

    if (hit === buttonCap) {
      cursor = 'pointer';
      label = props.playing ? 'Pausar tocadiscos' : 'Arrancar tocadiscos';
    } else if (hit === screenMesh && props.countryCode) {
      cursor = 'pointer';
      label = 'Ver en el globo';
    } else if (hit === labelMesh) {
      cursor = 'pointer';
      label = props.playing ? 'Pausar' : 'Reproducir';
    } else if (hit === vinylMesh && props.seekable) {
      const p = seekProgressFromEvent(e);
      if (p !== null) {
        cursor = 'grab';
        label = 'Arrastra sobre los surcos para cambiar de posición';
      }
    } else if (hitActor?.data) {
      nextSleeve = hitActor.slotIndex;
      cursor = 'pointer';
      label = hitActor.slotIndex === 0 ? 'Ver funda y notas' : `Siguiente: ${hitActor.data.title} — ${hitActor.data.artist}`;
    }

    if (nextSleeve !== hoveredSleeve) {
      hoveredSleeve = nextSleeve;
      for (const a of sleeveActors) {
        a.hoverLift = a.slotIndex === hoveredSleeve && a.slotIndex > 0 ? 0.16 : 0;
      }
    }
    renderer.domElement.style.cursor = cursor;
    callbacks.onHoverChange(label);
  };

  const onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0) return;
    setPointerNDC(e);
    raycaster.setFromCamera(pointer, camera);
    const hits = raycaster.intersectObjects(hitTargets(), false);
    const hit = hits[0]?.object;
    if (!hit) return;
    const hitActor = findActorByHit(hit);

    if (hit === buttonCap) {
      buttonPress = 1;
      callbacks.onToggle();
    } else if (hit === screenMesh && props.countryCode) {
      callbacks.onOpenGlobe(props.countryCode);
    } else if (hit === labelMesh) {
      callbacks.onToggle();
    } else if (hit === vinylMesh && props.seekable) {
      const p = seekProgressFromEvent(e);
      if (p !== null) {
        draggingSeek = true;
        dragProgress = p;
        renderer.domElement.setPointerCapture?.(e.pointerId);
        renderer.domElement.style.cursor = 'grabbing';
      }
    } else if (hitActor?.data) {
      if (hitActor.slotIndex === 0) callbacks.onOpenSleeve();
      else if (hitActor.data.queueIndex !== undefined) callbacks.onSelectQueue(hitActor.data.queueIndex);
    }
  };

  const onPointerUp = (e: PointerEvent) => {
    if (!draggingSeek) return;
    draggingSeek = false;
    renderer.domElement.releasePointerCapture?.(e.pointerId);
    renderer.domElement.style.cursor = 'grab';
    liveProgress = dragProgress;
    callbacks.onSeek(dragProgress);
  };

  const onPointerLeave = () => {
    pointerX = 0;
    pointerY = 0;
    if (hoveredSleeve !== null) {
      hoveredSleeve = null;
      for (const a of sleeveActors) a.hoverLift = 0;
    }
    callbacks.onHoverChange(null);
  };

  renderer.domElement.addEventListener('pointermove', onPointerMove);
  renderer.domElement.addEventListener('pointerdown', onPointerDown);
  renderer.domElement.addEventListener('pointerup', onPointerUp);
  renderer.domElement.addEventListener('pointercancel', onPointerUp);
  renderer.domElement.addEventListener('pointerleave', onPointerLeave);

  // ── ResizeObserver ──
  const resize = () => {
    const w = Math.max(1, container.clientWidth);
    const h = Math.max(1, container.clientHeight);
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  };
  resize();
  const ro = new ResizeObserver(resize);
  ro.observe(container);

  // ── Bucle de animación (pausa en pestaña oculta) ──
  let [shadowYaw, shadowPitch] = [armYaw, armPitch];
  let omega = initial.playing ? rpmToRadPerSec(activeShellac ? RPM_78 : RPM_33) : 0;
  let lastTime = performance.now();
  let frameId = 0;
  let disposed = false;

  const animate = (now: number) => {
    if (disposed) return;
    frameId = requestAnimationFrame(animate);
    if (document.hidden) {
      lastTime = now;
      return;
    }

    const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
    lastTime = now;
    const still = reducedMotion();

    // Velocidad física del plato (33⅓ o 78 RPM con inercia real).
    const targetOmega = props.playing ? rpmToRadPerSec(activeShellac ? RPM_78 : RPM_33) : 0;
    omega = still ? targetOmega : stepMotor(omega, targetOmega, dt);
    if (omega > 1e-4) platterGroup.rotation.y -= omega * dt;

    // Brazo: ángulo (yaw) y elevación física en Z (pitch).
    const armProgress = draggingSeek ? dragProgress : props.kind === 'radio' ? 0.45 : liveProgress;
    const armActive = props.playing || draggingSeek;
    const targetYaw = armYawForProgress(armProgress, armActive);
    const targetPitch = props.playing && !draggingSeek ? 0 : draggingSeek ? 0.045 : LIFT_PITCH;
    const armLerp = still ? 1 : 1 - Math.exp(-dt * (draggingSeek ? 14 : 6.2));
    armYaw += (targetYaw - armYaw) * armLerp;
    armPitch += (targetPitch - armPitch) * armLerp;
    arm.pose(armYaw, armPitch);
    let moved = Math.abs(armYaw - shadowYaw) > 4e-4 || Math.abs(armPitch - shadowPitch) > 4e-4 || buttonPress > 0;

    // Botón Start/Stop con hundimiento táctil.
    buttonPress = Math.max(0, buttonPress - dt * 5.2);
    buttonCap.position.y = PLINTH_TOP + 0.028 - buttonPress * 0.018;

    // Avance fluido de las fundas en el estante trasero (de atrás hacia adelante).
    const sleeveLerp = still ? 1 : 1 - Math.exp(-dt * 8.5);
    const opacityLerp = still ? 1 : 1 - Math.exp(-dt * 11);
    for (const a of sleeveActors) {
      if (!a.group.visible) continue;
      const goalY = a.targetPose.y + a.hoverLift;
      moved ||= Math.abs(goalY - a.group.position.y) + Math.abs(a.targetPose.x - a.group.position.x) + Math.abs(a.targetPose.z - a.group.position.z) + Math.abs(a.targetOpacity - a.opacity) > 1e-3;
      a.group.position.x += (a.targetPose.x - a.group.position.x) * sleeveLerp;
      a.group.position.y += (goalY - a.group.position.y) * sleeveLerp;
      a.group.position.z += (a.targetPose.z - a.group.position.z) * sleeveLerp;
      a.group.rotation.x += (a.targetPose.rotX - a.group.rotation.x) * sleeveLerp;
      const nextScale = a.group.scale.x + (a.targetPose.scale - a.group.scale.x) * sleeveLerp;
      a.group.scale.setScalar(nextScale);

      a.currentShade += (a.targetShade - a.currentShade) * sleeveLerp;
      a.frontMat.color.setScalar(a.currentShade * coverTone());

      a.opacity += (a.targetOpacity - a.opacity) * opacityLerp;
      a.frontMat.opacity = a.opacity;
      a.spineMat.opacity = a.opacity;
      a.backMat.opacity = a.opacity;

      const solid = a.opacity > 0.995;
      a.disc.position.x += ((a.hoverLift ? 0.3 : 0.02) - a.disc.position.x) * sleeveLerp;
      a.disc.visible = solid && a.disc.position.x > 0.045;
      moved ||= a.disc.visible;

      if (a.exiting && a.opacity < 0.03) {
        moved = true;
        a.group.visible = false;
        a.exiting = false;
        a.data = undefined;
        a.opacity = 0;
      }
    }

    // Transición suave de cámara + parallax mínimo con el ratón.
    const camLerp = still ? 1 : 1 - Math.exp(-dt * 4.2);
    const parallaxScale = still || draggingSeek || props.idle || props.view === 'top' ? 0 : 0.14;
    const goalPos = desiredCamPos.clone();
    goalPos.x += pointerX * parallaxScale;
    goalPos.y -= pointerY * parallaxScale * 0.55;
    currentCamPos.lerp(goalPos, camLerp);
    currentTarget.lerp(desiredTarget, camLerp);
    if (Math.abs(camera.fov - desiredFov) > 0.01) {
      camera.fov += (desiredFov - camera.fov) * camLerp;
      camera.updateProjectionMatrix();
    }
    camera.position.copy(currentCamPos);
    camera.lookAt(currentTarget);

    if (moved) {
      [shadowYaw, shadowPitch] = [armYaw, armPitch];
      renderer.shadowMap.needsUpdate = true;
    }
    renderer.render(scene, camera);
  };

  frameId = requestAnimationFrame(animate);

  return {
    update(next) {
      const screenChanged =
        next.countryCode !== props.countryCode ||
        next.kind !== props.kind ||
        next.art !== props.art ||
        next.playing !== props.playing ||
        next.accentHex !== props.accentHex ||
        next.year !== props.year;

      props = { ...next };
      if (!draggingSeek) liveProgress = next.progress;

      applyShellacMaterial(next.art === 'label');
      refreshLabel(next);
      refreshThemeAndFinish(next.light, next.finish);

      // LED y luz cálida mínima sobre la aguja en `--accent`.
      ledMat.color.set(next.accentHex);
      ledMat.emissive.set(next.accentHex);
      ledMat.emissiveIntensity = next.playing ? 1.85 : 0.26;
      ledGlow.color.set(next.accentHex);
      ledGlow.intensity = next.playing ? 0.08 : 0.01;
      arm.tint(next.accentHex);

      if (screenChanged) refreshScreen(next);
      refreshSleeves(next.sleeves);
      applyCameraGoal(next);
    },
    setProgress(progress) {
      if (!draggingSeek) liveProgress = progress;
    },
    dispose() {
      disposed = true;
      cancelAnimationFrame(frameId);
      ro.disconnect();
      artAbort?.abort();
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      renderer.domElement.removeEventListener('pointercancel', onPointerUp);
      renderer.domElement.removeEventListener('pointerleave', onPointerLeave);
      studio.dispose();
      day?.dispose();
      pressing.dispose();
      cardboardMaps.dispose();
      plinthSurface.dispose();
      strobeTex.dispose();
      for (const item of disposables) item.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}
