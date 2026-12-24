import { isAccent, type TabletopAccent } from '@/lib/tabletopAccent';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { DEFAULT_CHOICES } from '@shared/aiModels';
import type { AiChoice } from '@shared/aiTasks';
import type { AiProviderId } from '@shared/types';
import { cleanMix, EMPTY_MIX, type Mix } from '@/lib/mix';
import { safeStorage } from '@/lib/storageNotice';

export type ThemePreference = 'system' | 'light' | 'dark';
export type TabletopViewMode = 'desk' | 'top' | 'sleeve';
export type TabletopFinish = 'auto' | 'obsidian' | 'silver' | 'walnut';

const isTabletopView = (v: unknown): v is TabletopViewMode => v === 'desk' || v === 'top' || v === 'sleeve';
const isTabletopFinish = (v: unknown): v is TabletopFinish => v === 'auto' || v === 'obsidian' || v === 'silver' || v === 'walnut';

interface SettingsState {
  volume: number;
  muted: boolean;
  /** Tema de color de la interfaz: sigue el sistema o fuerza claro/oscuro. */
  theme: ThemePreference;
  /** Cuando se acaba la cola, sigue con la radio de YouTube Music de la última canción. */
  continueWithRadio: boolean;
  /** Ver el vídeo en lugar del disco, cuando la grabación lo tiene. */
  showVideo: boolean;
  /** El globo con relieve o plano y esquemático (más liviano). */
  globeStyle: 'relief' | 'flat';
  /** IA preferida: '' = la primera conectada; 'none' = no usar IA. */
  aiProvider: AiProviderId | '' | 'none';
  /** Modelo y nivel de razonamiento de cada IA (lo que falte, el recomendado). */
  aiChoices: Partial<Record<AiProviderId, AiChoice>>;
  /** Permite investigar escenas musicales en la web con la CLI elegida (en segundo plano, desactivado por defecto). */
  aiWebScene: boolean;
  /** Permite enviar un resumen compacto de gustos a la IA para enriquecer la playlist «Para mí» (desactivado por defecto). */
  aiTasteSummary: boolean;
  /** Con clave: si la IA elegida falla o agota el cupo, probar las otras gratuitas conectadas. */
  aiBackup: boolean;
  /** El mapa limpio se recorre con diez segundos de cada parada. */
  roamSound: boolean;
  /** El color de Sobremesa: el del disco o uno fijo. */
  tabletopAccent: TabletopAccent;
  /** Vista del tocadiscos 3D en Sobremesa (escritorio). */
  tabletopView: TabletopViewMode;
  /** Acabado del plinto del tocadiscos 3D. */
  tabletopFinish: TabletopFinish;
  /** Con qué se arma el recorrido del mapa limpio. */
  mix: Mix;
  set(patch: Partial<Omit<SettingsState, 'set'>>): void;
}

export const SETTINGS_KEY = 'atlas.settings.v3';

const DEFAULTS = {
  volume: 80,
  muted: false,
  // El globo se diseñó de noche: el claro y el del sistema se eligen en Ajustes.
  theme: 'dark' as ThemePreference,
  continueWithRadio: true,
  showVideo: false,
  globeStyle: 'relief' as SettingsState['globeStyle'],
  aiProvider: '' as SettingsState['aiProvider'],
  aiChoices: {} as SettingsState['aiChoices'],
  aiWebScene: false,
  aiTasteSummary: false,
  aiBackup: true,
  roamSound: false,
  tabletopAccent: 'cover' as TabletopAccent,
  tabletopView: 'desk' as TabletopViewMode,
  tabletopFinish: 'auto' as TabletopFinish,
  mix: EMPTY_MIX,
};

/** Ajustes de versiones anteriores (un campo por IA) → modelo + razonamiento. */
export function migrateSettings(old: Record<string, unknown> | undefined): Partial<SettingsState> {
  const s = old ?? {};
  const str = (v: unknown) => (typeof v === 'string' ? v : '');
  const choices: Partial<Record<AiProviderId, AiChoice>> = { ...((s.aiChoices as SettingsState['aiChoices']) ?? {}) };
  const tiers = (s.aiTiers ?? {}) as Record<string, string>;
  // Niveles antiguos: «best» / «balanced» / «fast».
  const claudeTier: Record<string, AiChoice> = { best: { model: 'opus', effort: 'medium' }, balanced: { model: 'sonnet', effort: 'low' }, fast: { model: 'haiku', effort: 'low' } };
  const codexTier: Record<string, AiChoice> = { best: { effort: 'high' }, balanced: { effort: 'medium' }, fast: { effort: 'low' } };
  if (!choices.claude && claudeTier[tiers.claude]) choices.claude = claudeTier[tiers.claude];
  if (!choices.chatgpt && codexTier[tiers.chatgpt]) choices.chatgpt = codexTier[tiers.chatgpt];
  if (!choices.gemini && str(s.agyModel)) {
    const id = str(s.agyModel);
    const effort = id.match(/-(minimal|low|medium|high)$/)?.[1] ?? '';
    choices.gemini = { model: effort ? id.slice(0, -effort.length - 1) : id, effort };
  }
  if (!choices.ollama && str(s.ollamaModel)) choices.ollama = { model: str(s.ollamaModel), effort: DEFAULT_CHOICES.ollama.effort };
  if (!choices.geminiKey && str(s.geminiModel)) choices.geminiKey = { model: str(s.geminiModel), effort: DEFAULT_CHOICES.geminiKey.effort };
  if (!choices.gateway && str(s.gatewayModel)) choices.gateway = { model: str(s.gatewayModel), effort: '' };
  const rawTheme = str(s.theme);
  const theme: ThemePreference = rawTheme === 'light' || rawTheme === 'dark' ? rawTheme : DEFAULTS.theme;
  return {
    volume: typeof s.volume === 'number' ? s.volume : DEFAULTS.volume,
    muted: typeof s.muted === 'boolean' ? s.muted : DEFAULTS.muted,
    theme,
    continueWithRadio: typeof s.continueWithRadio === 'boolean' ? s.continueWithRadio : DEFAULTS.continueWithRadio,
    showVideo: s.showVideo === true,
    globeStyle: s.globeStyle === 'flat' ? 'flat' : 'relief',
    aiProvider: (str(s.aiProvider) as SettingsState['aiProvider']) || '',
    aiChoices: choices,
    aiWebScene: typeof s.aiWebScene === 'boolean' ? s.aiWebScene : DEFAULTS.aiWebScene,
    aiTasteSummary: typeof s.aiTasteSummary === 'boolean' ? s.aiTasteSummary : DEFAULTS.aiTasteSummary,
    aiBackup: typeof s.aiBackup === 'boolean' ? s.aiBackup : DEFAULTS.aiBackup,
    roamSound: s.roamSound === true,
    tabletopAccent: isAccent(s.tabletopAccent) ? s.tabletopAccent : DEFAULTS.tabletopAccent,
    tabletopView: isTabletopView(s.tabletopView) ? s.tabletopView : DEFAULTS.tabletopView,
    tabletopFinish: isTabletopFinish(s.tabletopFinish) ? s.tabletopFinish : DEFAULTS.tabletopFinish,
    mix: cleanMix(s.mix),
  };
}

export const useSettings = create<SettingsState>()(
  persist(
    (set) => ({
      ...DEFAULTS,
      set: (patch) => set(patch),
    }),
    {
      name: SETTINGS_KEY,
      storage: createJSONStorage(() => safeStorage),
      // 5: «Sistema» era lo que venía de fábrica; ahora es el oscuro.
      version: 5,
      migrate: (persisted) => migrateSettings(persisted as Record<string, unknown>) as SettingsState,
    },
  ),
);

/** Modelo y razonamiento elegidos para esa IA (lo no elegido, el recomendado). */
export function aiChoiceFor(provider: AiProviderId): Required<AiChoice> {
  const saved = useSettings.getState().aiChoices[provider];
  return { ...DEFAULT_CHOICES[provider], ...Object.fromEntries(Object.entries(saved ?? {}).filter(([, v]) => typeof v === 'string')) };
}

export function setAiChoice(provider: AiProviderId, patch: AiChoice): void {
  const { aiChoices, set } = useSettings.getState();
  set({ aiChoices: { ...aiChoices, [provider]: { ...aiChoiceFor(provider), ...patch } } });
}
