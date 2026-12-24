import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/platform/bridge', () => ({
  bridge: {
    platform: 'desktop',
    player: {
      load: vi.fn(async () => {}),
      play: vi.fn(async () => {}),
      pause: vi.fn(async () => {}),
      stop: vi.fn(async () => {}),
      seek: vi.fn(async () => {}),
      setVolume: vi.fn(async () => {}),
      setMuted: vi.fn(async () => {}),
      onState: () => () => {},
      onCommand: () => () => {},
    },
    system: { openExternal: vi.fn(async () => {}) },
    ytm: {},
  },
  hasAccounts: false,
  isDesktop: true,
  isPhone: false,
  errorMessage: (e: Error) => e.message,
}));

import {
  CAMERA_PRESETS,
  GROOVE_INNER_R,
  GROOVE_OUTER_R,
  REST_R,
  RPM_33,
  RPM_78,
  SLEEVE_ENTER_BACK_POSE,
  SLEEVE_EXIT_POSE,
  SLEEVE_SLOTS,
  SPINDLE_X,
  SPINDLE_Z,
  armYawForProgress,
  formatCoords,
  localTimeOf,
  needleRadiusFor,
  progressFromLocalPoint,
  rpmToRadPerSec,
  sleeveSlotPose,
  stepMotor,
  stylusWorldPos,
  trackingError,
} from '@/lib/turntableMath';
import { formatSleepRemaining, useSleepTimer } from '@/stores/sleepTimer';
import { usePlayer } from '@/stores/player';

describe('cinemática del tocadiscos 3D', () => {
  it('posa la aguja exactamente sobre el radio objetivo en inicio, mitad, final y reposo', () => {
    const cases: Array<[number, boolean, number]> = [
      [0, true, GROOVE_OUTER_R],
      [0.5, true, (GROOVE_OUTER_R + GROOVE_INNER_R) / 2],
      [1, true, GROOVE_INNER_R],
      [0.4, false, REST_R],
    ];
    for (const [progress, playing, expectedRadius] of cases) {
      expect(needleRadiusFor(progress, playing)).toBeCloseTo(expectedRadius, 6);
      const yaw = armYawForProgress(progress, playing);
      const tip = stylusWorldPos(yaw);
      const dist = Math.hypot(tip.x - SPINDLE_X, tip.z - SPINDLE_Z);
      expect(dist).toBeCloseTo(expectedRadius, 6);
    }
  });

  it('la cápsula mira a lo largo del surco en todo el recorrido, no hacia fuera del disco', () => {
    for (let radius = GROOVE_INNER_R; radius <= GROOVE_OUTER_R; radius += 0.05) {
      // Seis grados: por encima se nota a simple vista que el cabezal está torcido.
      expect(Math.abs(trackingError(radius))).toBeLessThan((6 * Math.PI) / 180);
    }
  });

  it('convierte una intersección radial sobre el vinilo en progreso 0..1 y rechaza zonas fuera de surco', () => {
    expect(progressFromLocalPoint(GROOVE_OUTER_R, 0)).toBeCloseTo(0, 6);
    expect(progressFromLocalPoint(0, GROOVE_INNER_R)).toBeCloseTo(1, 6);
    expect(progressFromLocalPoint((GROOVE_OUTER_R + GROOVE_INNER_R) / 2, 0)).toBeCloseTo(0.5, 6);
    expect(progressFromLocalPoint(0.1, 0.1)).toBeNull();
    expect(progressFromLocalPoint(2.2, 0)).toBeNull();
  });

  it('simula inercia de motor acelerando más rápido que frenando y distingue 33⅓ de 78 RPM', () => {
    const w33 = rpmToRadPerSec(RPM_33);
    const w78 = rpmToRadPerSec(RPM_78);
    expect(w78).toBeGreaterThan(w33 * 2.2);

    const accel = stepMotor(0, w33, 0.05);
    const brake = stepMotor(w33, 0, 0.05);
    expect(accel).toBeGreaterThan(0);
    expect(accel).toBeLessThan(w33);
    expect(brake).toBeGreaterThan(0);
    expect(brake).toBeLessThan(w33);
    // En el mismo intervalo el frenado pierde menos velocidad relativa que la aceleración ganada.
    expect(w33 - brake).toBeLessThan(accel);
  });

  it('define presets de cámara válidos y formatea coordenadas y hora local', () => {
    for (const id of ['desk', 'top'] as const) {
      const p = CAMERA_PRESETS[id];
      expect(p.fov).toBeGreaterThan(20);
      expect(p.fov).toBeLessThan(60);
      expect(p.position[1]).toBeGreaterThan(0.5);
    }
    expect(formatCoords(9.02, 38.74)).toBe('09°01′N · 038°44′E');
    expect(formatCoords(-33.45, -70.66)).toBe('33°27′S · 070°40′W');
    expect(localTimeOf('CL', new Date('2026-06-15T16:00:00Z'))).toMatch(/^\d{2}:\d{2}$/);
    expect(localTimeOf('ZZ')).toBe('');
  });

  it('ordena las fundas del estante trasero de adelante hacia atrás con profundidad y atenuación', () => {
    expect(SLEEVE_SLOTS).toBe(4);
    const front = sleeveSlotPose(0);
    const second = sleeveSlotPose(1);
    const third = sleeveSlotPose(2);
    const back = sleeveSlotPose(3);

    expect(front.shade).toBe(1);
    expect(front.z).toBeGreaterThan(second.z);
    expect(second.z).toBeGreaterThan(third.z);
    expect(third.z).toBeGreaterThan(back.z);
    expect(front.x).toBeLessThan(second.x);
    expect(second.x).toBeLessThan(third.x);
    expect(front.shade).toBeGreaterThan(second.shade);
    expect(second.shade).toBeGreaterThan(back.shade);
    expect(SLEEVE_EXIT_POSE.x).toBeLessThan(front.x);
    expect(SLEEVE_ENTER_BACK_POSE.z).toBeLessThan(back.z);
  });
});

describe('temporizador de sueño (sleepTimer)', () => {
  afterEach(() => {
    useSleepTimer.getState().cancel();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('formatea minutos, horas y fin de pista', () => {
    expect(formatSleepRemaining('off', 0)).toBe('');
    expect(formatSleepRemaining('track', 0)).toBe('Al terminar');
    expect(formatSleepRemaining('minutes', 840)).toBe('14 min');
    expect(formatSleepRemaining('minutes', 3600)).toBe('1 h');
    expect(formatSleepRemaining('minutes', 5400)).toBe('1 h 30 min');
  });

  it('pausa la reproducción al vencer un temporizador por minutos y se cancela limpio', () => {
    vi.useFakeTimers();
    const toggleSpy = vi.spyOn(usePlayer.getState(), 'toggle').mockImplementation(() => {});
    usePlayer.setState({ wants: true });

    useSleepTimer.getState().setMinutes(15);
    expect(useSleepTimer.getState().mode).toBe('minutes');
    vi.advanceTimersByTime(15 * 60 * 1000 + 1000);

    expect(useSleepTimer.getState().mode).toBe('off');
    expect(toggleSpy).toHaveBeenCalledTimes(1);

    useSleepTimer.getState().setMinutes(30);
    useSleepTimer.getState().cancel();
    vi.advanceTimersByTime(31 * 60 * 1000);
    expect(toggleSpy).toHaveBeenCalledTimes(1);
  });
});
