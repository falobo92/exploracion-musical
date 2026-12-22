import type { KeyboardEvent } from 'react';

/** Movimiento circular entre opciones. Las flechas del grupo no cambian el volumen ni la pista. */
export function choiceKeys(event: KeyboardEvent<HTMLElement>) {
  if (event.altKey || event.metaKey || event.ctrlKey || event.defaultPrevented) return;
  const target = event.target as HTMLElement;
  const role = target.getAttribute('role');
  if (role !== 'tab' && role !== 'radio') return;
  const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>(`button[role="${role}"]:enabled`)];
  const index = buttons.findIndex((b) => b === target);
  if (index < 0) return;
  let next: number;
  switch (event.key) {
    case 'ArrowLeft':
    case 'ArrowUp': next = (index + buttons.length - 1) % buttons.length; break;
    case 'ArrowRight':
    case 'ArrowDown': next = (index + 1) % buttons.length; break;
    case 'Home': next = 0; break;
    case 'End': next = buttons.length - 1; break;
    default: return;
  }
  event.preventDefault();
  buttons[next].focus();
  buttons[next].click();
}
