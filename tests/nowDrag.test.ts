import { describe, expect, it } from 'vitest';
import { axisOf, PILL_SWIPE, passed, resist, SHEET_SWIPE, speedOf, swipeStep } from '@/lib/nowDrag';

describe('Los gestos del reproductor del teléfono', () => {
  it('el eje se decide a los 10 px: antes es un toque', () => {
    expect(axisOf(6, -9)).toBeNull();
    expect(axisOf(-12, 4)).toBe('x');
    expect(axisOf(3, -11)).toBe('y');
  });
  it('lo que no tiene a dónde ir cede la cuarta parte', () => {
    expect(resist(80, true)).toBe(80);
    expect(resist(80, false)).toBe(20);
  });
  it('a la izquierda es la siguiente y a la derecha la anterior, por distancia o por impulso', () => {
    expect(swipeStep(-60, 0, PILL_SWIPE)).toBe(1);
    expect(swipeStep(60, 0, PILL_SWIPE)).toBe(-1);
    expect(swipeStep(-20, -0.5, PILL_SWIPE)).toBe(1);
    expect(swipeStep(-40, -0.1, PILL_SWIPE)).toBe(0);
  });
  it('si al soltar se vuelve con fuerza, no cambia', () => {
    expect(swipeStep(-90, 0.6, PILL_SWIPE)).toBe(0);
    expect(passed(120, -0.8, 1, SHEET_SWIPE)).toBe(false);
  });
  it('la hoja se cierra a más de 80 px o con un latigazo hacia abajo', () => {
    expect(passed(81, 0, 1, SHEET_SWIPE)).toBe(true);
    expect(passed(30, 0.5, 1, SHEET_SWIPE)).toBe(true);
    expect(passed(60, 0.2, 1, SHEET_SWIPE)).toBe(false);
    expect(passed(-200, 1, 1, SHEET_SWIPE)).toBe(false);
  });
  it('un dedo que se detuvo antes de soltar ya no lleva impulso', () => {
    expect(speedOf([{ t: 0, x: 0, y: 0 }, { t: 50, x: 0, y: 30 }]).vy).toBeCloseTo(0.6);
    expect(speedOf([{ t: 0, x: 0, y: 0 }, { t: 50, x: 0, y: 30 }, { t: 400, x: 0, y: 30 }]).vy).toBe(0);
  });
});
