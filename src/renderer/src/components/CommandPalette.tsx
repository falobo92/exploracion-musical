import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { ArrowRight, Dices, Earth, Heart, History, Moon, Play, Search, Sparkles, Sun, X } from '@/components/icons';
import { normalize } from '@shared/text';
import { askMadness, askNew, askForYou, askPhrase, askSurprise } from '@/lib/askFirst';
import { cx } from '@/lib/cx';
import { findPlaces, type FoundPlace } from '@/lib/findPlaces';
import { listenTo, openPlaceId, playFrom } from '@/lib/go';
import { entryOf, openEntry, type EntryKind, MODES } from '@/lib/modes';
import { useShowcase } from '@/hooks/useShowcase';
import { bridge } from '@/platform/bridge';
import { useExplore } from '@/stores/explore';
import { channelNow } from '@/stores/channel';
import { usePlayer } from '@/stores/player';
import { useSettings } from '@/stores/settings';
import { useUi } from '@/stores/ui';
import { SHOWCASE_TITLE } from './atlas/Home';
import { EXAMPLES } from './Search';
import { useOverlay } from './ui';

interface CommandItem {
  id: string;
  group: string;
  label: string;
  hint?: string;
  icon: typeof Search;
  accent?: boolean;
  run: () => void;
}

/** Paleta de comandos global ⌘K (estilo Raycast/Linear) para escritorio. */
export function CommandPalette() {
  const open = useUi((s) => s.commandOpen);
  const recent = useExplore((s) => s.recent);
  const theme = useSettings((s) => s.theme);
  const showcase = useShowcase(open);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [remote, setRemote] = useState<{ q: string; items: string[] }>({ q: '', items: [] });
  const inputRef = useRef<HTMLInputElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const listId = useId();
  const close = () => useUi.getState().setCommandOpen(false);
  useOverlay(open);

  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    setQuery('');
    setActive(0);
    const id = window.setTimeout(() => inputRef.current?.focus({ preventScroll: true }), 20);
    return () => {
      window.clearTimeout(id);
      if (previous?.isConnected && previous.getClientRects().length > 0) {
        previous.focus({ preventScroll: true });
      }
    };
  }, [open]);

  const q = normalize(query.trim());
  useEffect(() => {
    if (!open || q.length < 2) return;
    let alive = true;
    const id = window.setTimeout(() => {
      bridge.ytm
        .suggestions(query.trim())
        .then((items) => alive && setRemote({ q, items }))
        .catch(() => undefined);
    }, 150);
    return () => {
      alive = false;
      window.clearTimeout(id);
    };
  }, [open, q, query]);

  const items = useMemo<CommandItem[]>(() => {
    const out: CommandItem[] = [];
    const runSearch = (text: string) => {
      close();
      askPhrase(text);
    };

    // Todos los modos, también los que no abren panel; la sobremesa en silencio empieza los discos del globo.
    const startDay = () => {
      if (showcase[0] && !usePlayer.getState().current() && !channelNow()) playFrom(showcase[0], showcase, SHOWCASE_TITLE);
    };
    const labCommands: Array<CommandItem & { words: string }> = [...MODES.map((m): EntryKind => m.kind), 'roam' as const, 'tabletop' as const].map((kind) => {
      const { name, hint, icon, words } = entryOf(kind);
      return {
        id: `lab:${kind}`, group: 'Modos', label: name, hint: hint, icon, words,
        run: () => {
          close();
          openEntry(kind, startDay);
        },
      };
    });

    if (!q) {
      out.push(
        {
          id: 'act:madness',
          group: 'Acciones rápidas',
          label: 'Locura',
          hint: 'Playlist global sin repetir país, década ni estilo',
          icon: Sparkles,
          accent: true,
          run: () => {
            close();
            askMadness('balanced');
          },
        },
        {
          id: 'act:surprise',
          group: 'Acciones rápidas',
          label: 'Al azar',
          hint: 'Una escena sorpresa del mundo',
          icon: Dices,
          run: () => {
            close();
            askSurprise();
          },
        },
        {
          id: 'act:new',
          group: 'Acciones rápidas',
          label: 'Un país nuevo',
          hint: 'Música de un lugar que nunca escuchaste',
          icon: Earth,
          run: () => {
            close();
            askNew();
          },
        },
        {
          id: 'act:foryou',
          group: 'Acciones rápidas',
          label: 'Para mí',
          hint: 'Mezcla afín a tus favoritas e historial',
          icon: Heart,
          run: () => {
            close();
            askForYou();
          },
        },
        ...labCommands,
        {
          id: 'act:theme',
          group: 'Navegación',
          label: theme === 'light' ? 'Cambiar a modo oscuro' : 'Cambiar a modo claro',
          icon: theme === 'light' ? Moon : Sun,
          run: () => {
            useSettings.getState().set({ theme: theme === 'light' ? 'dark' : 'light' });
            close();
          },
        },
      );
      for (const r of recent.slice(0, 4)) {
        out.push({
          id: `rec:${r.text}`,
          group: 'Recientes',
          label: r.text,
          icon: History,
          run: () => runSearch(r.text),
        });
      }
      return out;
    }

    // Buscar texto libre primero
    out.push({
      id: `go:${query}`,
      group: 'Explorar',
      label: `Explorar «${query.trim()}»`,
      hint: 'Enter',
      icon: ArrowRight,
      accent: true,
      run: () => runSearch(query.trim()),
    });

    // Después de buscar: «radio» o «mapa» también son cosas que se buscan
    labCommands
      .filter((cmd) => normalize(cmd.label).includes(q) || cmd.words.includes(q))
      .slice(0, 3)
      .forEach((cmd) => out.push(cmd));

    // Lugares y estilos del globo
    findPlaces(query, 4).forEach((place: FoundPlace) => {
      out.push({
        id: `place:${place.id}:${place.style ?? ''}`,
        group: 'En el globo',
        label: place.name,
        hint: place.detail,
        icon: place.style ? Play : Earth,
        run: () => {
          close();
          if (place.style) {
            useUi.getState().setView('explore');
            void listenTo(place.id, place.style);
          } else {
            openPlaceId(place.id);
          }
        },
      });
    });

    // Recientes y sugerencias
    recent
      .filter((r) => normalize(r.text).includes(q))
      .slice(0, 3)
      .forEach((r) => {
        out.push({
          id: `rec:${r.text}`,
          group: 'Recientes',
          label: r.text,
          icon: History,
          run: () => runSearch(r.text),
        });
      });

    if (remote.q === q) {
      remote.items.slice(0, 4).forEach((text) => {
        if (out.some((x) => normalize(x.label) === normalize(text))) return;
        out.push({
          id: `yt:${text}`,
          group: 'Sugerencias',
          label: text,
          icon: Search,
          run: () => runSearch(text),
        });
      });
    }

    EXAMPLES.filter((e) => normalize(e).includes(q))
      .slice(0, 2)
      .forEach((e) => {
        out.push({
          id: `ex:${e}`,
          group: 'Ideas',
          label: e,
          icon: Sparkles,
          run: () => runSearch(e),
        });
      });

    return out.slice(0, 11);
  }, [q, query, recent, remote, theme, showcase]);

  useEffect(() => setActive(0), [q, open]);
  useEffect(() => {
    if (open && items[active]) {
      document.getElementById(`${listId}-${active}`)?.scrollIntoView({ block: 'nearest' });
    }
  }, [active, open, items, listId]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        close();
      } else if (e.key === 'Tab' && dialogRef.current) {
        const focusables = [
          ...dialogRef.current.querySelectorAll<HTMLElement>(
            'button:not(:disabled):not([tabindex="-1"]), input:not(:disabled), [href], select, textarea, [tabindex]:not([tabindex="-1"])',
          ),
        ].filter((el) => el.getClientRects().length > 0);
        if (!focusables.length) {
          e.preventDefault();
          return;
        }
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const at = document.activeElement;
        if (e.shiftKey && (at === first || !dialogRef.current.contains(at))) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && (at === last || !dialogRef.current.contains(at))) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open]);

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          onPointerDown={(e) => e.target === e.currentTarget && close()}
          className="fixed inset-0 z-[70] flex items-start justify-center bg-black/55 px-4 pt-[12vh] backdrop-blur-sm"
        >
          <motion.div
            ref={dialogRef}
            role="dialog"
            aria-modal
            aria-label="Paleta de comandos"
            initial={{ opacity: 0, scale: 0.96, y: -12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: -8 }}
            transition={{ type: 'spring', stiffness: 450, damping: 34 }}
            className="glass-obsidian w-full max-w-[600px] overflow-hidden rounded-3xl text-ink"
          >
            <div className="flex items-center gap-3 border-b border-line px-4">
              <Search size={18} className="shrink-0 text-ink-3" aria-hidden />
              <input
                ref={inputRef}
                role="combobox"
                aria-expanded={true}
                aria-controls={listId}
                aria-autocomplete="list"
                aria-activedescendant={items[active] ? `${listId}-${active}` : undefined}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowDown' && items.length) {
                    e.preventDefault();
                    setActive((a) => (a + 1) % items.length);
                  } else if (e.key === 'ArrowUp' && items.length) {
                    e.preventDefault();
                    setActive((a) => (a <= 0 ? items.length - 1 : a - 1));
                  } else if (e.key === 'Enter' && items[active]) {
                    e.preventDefault();
                    items[active].run();
                  }
                }}
                placeholder="Estilo, país, álbum, época o acción…"
                aria-label="Buscar o ejecutar comando"
                className="h-14 min-w-0 flex-1 bg-transparent text-lead text-ink outline-none placeholder:text-ink-3"
                autoComplete="off"
                spellCheck={false}
              />
              {query && (
                <button
                  type="button"
                  aria-label="Borrar"
                  onClick={() => setQuery('')}
                  className="grid size-8 place-items-center rounded-full text-ink-3 hover:bg-sunken hover:text-ink"
                >
                  <X size={15} />
                </button>
              )}
            </div>

            <div id={listId} role="listbox" aria-label="Comandos y resultados" className="max-h-[min(420px,56vh)] overflow-y-auto p-2">
              {items.map((item, i) => {
                const showGroup = i === 0 || items[i - 1].group !== item.group;
                const Icon = item.icon;
                return (
                  <div key={item.id} role="presentation">
                    {showGroup && (
                      <div aria-hidden className="px-3 pt-2.5 pb-1 text-micro font-semibold text-ink-3">
                        {item.group}
                      </div>
                    )}
                    <button
                      type="button"
                      id={`${listId}-${i}`}
                      role="option"
                      aria-selected={i === active}
                      tabIndex={-1}
                      onMouseEnter={() => setActive(i)}
                      onClick={item.run}
                      className={cx(
                        'flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors',
                        i === active ? 'bg-sunken text-ink' : 'text-ink-2',
                      )}
                    >
                      <span
                        className={cx(
                          'grid size-8 shrink-0 place-items-center rounded-lg',
                          item.accent ? 'bg-cta text-cta-ink' : 'bg-paper/60 text-ink-2',
                        )}
                      >
                        <Icon size={15} aria-hidden />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-label font-medium text-ink">
                          {item.label}
                        </span>
                        {item.hint && (
                          <span className="block truncate text-micro text-ink-3">
                            {item.hint}
                          </span>
                        )}
                      </span>
                    </button>
                  </div>
                );
              })}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
