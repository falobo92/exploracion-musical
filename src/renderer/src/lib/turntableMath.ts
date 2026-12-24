import { PLACE_ROWS } from '@/data/places.generated';

/**
 * Geometría y cinemática puras del tocadiscos 3D («Estudio Cartográfico»).
 * Sin DOM ni WebGL para poder probarlas directamente en Vitest.
 */

export const PLINTH_W = 4.65;
export const PLINTH_D = 3.6;
export const PLINTH_H = 0.36;
export const FOOT_H = 0.14;
export const PLINTH_TOP = FOOT_H + PLINTH_H;

/** Eje del plato desplazado hacia la izquierda para dar sitio al brazo y al visor cartográfico. */
export const SPINDLE_X = -0.62;
export const SPINDLE_Z = 0.04;

export const WELL_R = 1.62;
export const PLATTER_R = 1.56;
export const PLATTER_H = 0.16;
export const VINYL_R = 1.49;
export const VINYL_H = 0.026;
export const VINYL_TOP_Y = PLINTH_TOP + 0.08 + VINYL_H;

/** Zona con surcos reproducibles y zona de etiqueta. */
export const GROOVE_OUTER_R = 1.41;
export const GROOVE_INNER_R = 0.58;
export const LABEL_R_LP = 0.49;
export const LABEL_R_SHELLAC = 0.66;
export const REST_R = 1.72;

/** Pivote cardánico del brazo en la esquina trasera derecha. */
export const PIVOT_X = 1.46;
export const PIVOT_Z = -1.04;
export const PIVOT_TO_SPINDLE = Math.hypot(SPINDLE_X - PIVOT_X, SPINDLE_Z - PIVOT_Z);
export const ARM_LENGTH = 2.34;
/**
 * Cuánto gira el cabezal hacia el centro del disco. Un brazo con pivote no sigue el surco en línea recta:
 * con este ángulo la cápsula queda casi tangente en todo el recorrido.
 */
export const HEAD_OFFSET = Math.asin((GROOVE_OUTER_R + GROOVE_INNER_R) / 4 / ARM_LENGTH);
/** Lo que se levanta el brazo cuando no toca. */
export const LIFT_PITCH = 0.068;
export const ARM_BASE_YAW = Math.atan2(-(SPINDLE_Z - PIVOT_Z), SPINDLE_X - PIVOT_X);

/** Velocidades reales de giro. */
export const RPM_33 = 33 + 1 / 3;
export const RPM_78 = 78;
export const rpmToRadPerSec = (rpm: number): number => (rpm * Math.PI * 2) / 60;

/**
 * Avanza la velocidad angular del motor con inercia realista:
 * arranque suave (~0.9 s) y frenado libre (~1.7 s).
 */
export function stepMotor(currentOmega: number, targetOmega: number, dt: number): number {
  const safeDt = Math.max(0, Math.min(0.1, dt));
  const speedingUp = Math.abs(targetOmega) > Math.abs(currentOmega);
  const tau = speedingUp ? 0.28 : 0.62;
  const k = 1 - Math.exp(-safeDt / tau);
  const next = currentOmega + (targetOmega - currentOmega) * k;
  return Math.abs(next - targetOmega) < 1e-4 ? targetOmega : next;
}

/** Acota un progreso a 0..1. */
export const clamp01 = (v: number): number => (Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : 0);

/** Radio al eje de la aguja según progreso (0 = primer surco, 1 = último) o en reposo. */
export function needleRadiusFor(progress: number, playing: boolean): number {
  if (!playing) return REST_R;
  const p = clamp01(progress);
  return GROOVE_OUTER_R - p * (GROOVE_OUTER_R - GROOVE_INNER_R);
}

/**
 * Ángulo horizontal (`yaw`, rad) en torno al pivote para que la aguja local en `(ARM_LENGTH, 0, 0)`
 * caiga exactamente sobre el radio pedido respecto al eje del plato (ley de cosenos).
 */
export function armYawForRadius(radius: number): number {
  const cos = (ARM_LENGTH ** 2 + PIVOT_TO_SPINDLE ** 2 - radius ** 2) / (2 * ARM_LENGTH * PIVOT_TO_SPINDLE);
  const clamped = Math.max(-1, Math.min(1, cos));
  const delta = Math.acos(clamped);
  return ARM_BASE_YAW + delta;
}

export function armYawForProgress(progress: number, playing: boolean): number {
  return armYawForRadius(needleRadiusFor(progress, playing));
}

/** Lo que se desvía la cápsula de la tangente del surco en un radio, en radianes. */
export function trackingError(radius: number): number {
  const cos = (ARM_LENGTH ** 2 + radius ** 2 - PIVOT_TO_SPINDLE ** 2) / (2 * ARM_LENGTH * radius);
  return Math.PI / 2 - Math.acos(Math.max(-1, Math.min(1, cos))) - HEAD_OFFSET;
}

/** Coordenadas (x, z) de la punta de la aguja en el mundo para un `yaw` dado (verificación matemática). */
export function stylusWorldPos(yaw: number): { x: number; z: number } {
  return {
    x: PIVOT_X + ARM_LENGTH * Math.cos(yaw),
    z: PIVOT_Z - ARM_LENGTH * Math.sin(yaw),
  };
}

/**
 * Convierte un punto en el plano del vinilo (respecto al eje del plato) en progreso 0..1.
 * Devuelve `null` si queda fuera de la superficie de surcos útiles.
 */
export function progressFromLocalPoint(dx: number, dz: number): number | null {
  const r = Math.hypot(dx, dz);
  if (r < LABEL_R_LP * 0.9 || r > VINYL_R + 0.04) return null;
  const clamped = Math.max(GROOVE_INNER_R, Math.min(GROOVE_OUTER_R, r));
  return clamp01((GROOVE_OUTER_R - clamped) / (GROOVE_OUTER_R - GROOVE_INNER_R));
}

export type CameraPresetId = 'desk' | 'top';

export interface CameraPreset {
  position: readonly [number, number, number];
  target: readonly [number, number, number];
  fov: number;
}

/** Encuadres de cámara 3D para Desktop: Mesa (3/4) y Cenital. */
export const CAMERA_PRESETS: Record<CameraPresetId, CameraPreset> = {
  desk: {
    position: [-1.05, 5.15, 8.35],
    target: [1.85, 0.36, -0.35],
    fov: 31,
  },
  top: {
    position: [1.82, 9.65, 1.35],
    target: [1.82, 0.35, -0.45],
    fov: 32,
  },
};

/** Número de fundas visibles simultáneamente en el estante trasero. */
export const SLEEVE_SLOTS = 4;

export interface SleeveSlotPose {
  x: number;
  y: number;
  z: number;
  rotX: number;
  scale: number;
  /** Factor de brillo (1 al frente, ligeramente atenuado hacia atrás). */
  shade: number;
}

/**
 * Posición y profundidad de cada funda en el estante trasero (`index = 0` es la actual al frente).
 * El escalonado en X y Z deja ver claramente las 3 siguientes portadas de la cola.
 */
export function sleeveSlotPose(index: number): SleeveSlotPose {
  const i = Math.max(0, Math.min(SLEEVE_SLOTS - 1, Math.round(index)));
  return {
    x: -0.58 + i * 0.4,
    y: 0.96 + i * 0.025,
    z: 0.25 - i * 0.19,
    rotX: -0.145 - i * 0.012,
    scale: 1 - i * 0.012,
    shade: 1 - i * 0.11,
  };
}

/** Pose de salida lateral-frontal cuando la funda actual deja paso a la de atrás. */
export const SLEEVE_EXIT_POSE: SleeveSlotPose = {
  x: -1.48,
  y: 1.06,
  z: 0.62,
  rotX: -0.08,
  scale: 0.98,
  shade: 0.85,
};

/** Pose inicial discreta al fondo cuando entra una nueva funda a la cola. */
export const SLEEVE_ENTER_BACK_POSE: SleeveSlotPose = {
  x: 0.84,
  y: 1.02,
  z: -0.52,
  rotX: -0.19,
  scale: 0.95,
  shade: 0.56,
};

/** Factor de acercamiento suave en reposo (>5 s) cuando se está en vista `desk`. */
export const IDLE_ZOOM = 0.89;

/** Formatea latitud y longitud al estilo limpio de instrumento cartográfico: `09°01′N · 38°44′E`. */
export function formatCoords(lat: number, lng: number): string {
  const fmt = (value: number, pos: string, neg: string, padDeg: number) => {
    const abs = Math.abs(value);
    const deg = Math.floor(abs);
    const min = Math.round((abs - deg) * 60);
    const adjDeg = min === 60 ? deg + 1 : deg;
    const adjMin = min === 60 ? 0 : min;
    return `${String(adjDeg).padStart(padDeg, '0')}°${String(adjMin).padStart(2, '0')}′${value >= 0 ? pos : neg}`;
  };
  return `${fmt(lat, 'N', 'S', 2)} · ${fmt(lng, 'E', 'W', 3)}`;
}

const TIMEZONES = new Map(PLACE_ROWS.map((row) => [row[0], row[3]]));

/** Hora local `HH:MM` de la capital del país, o cadena vacía si no existe zona horaria. */
export function localTimeOf(code: string | undefined, now: Date = new Date()): string {
  if (!code) return '';
  const zone = TIMEZONES.get(code.toUpperCase());
  if (!zone) return '';
  try {
    return new Intl.DateTimeFormat('es', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: zone }).format(now);
  } catch {
    return '';
  }
}
