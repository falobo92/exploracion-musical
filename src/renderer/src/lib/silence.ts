let silent: string | undefined;

/** Un instante de WAV mudo. Se arma aquí porque la política de la app no deja sonar direcciones `data:`. */
export function silence(): string {
  const text = (word: string) => [...word].map((c) => c.charCodeAt(0));
  const bytes = [...text('RIFF'), 38, 0, 0, 0, ...text('WAVEfmt '), 16, 0, 0, 0, 1, 0, 1, 0, 64, 31, 0, 0, 64, 31, 0, 0, 1, 0, 8, 0, ...text('data'), 2, 0, 0, 0, 128, 128];
  return (silent ??= URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: 'audio/wav' })));
}
