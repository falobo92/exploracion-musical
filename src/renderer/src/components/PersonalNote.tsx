import { useEffect, useId, useRef, useState } from 'react';
import { Pencil, StickyNote, Trash2 } from '@/components/icons';
import { cx } from '@/lib/cx';
import { formatAgo } from '@/lib/format';
import { useLibrary } from '@/stores/library';
import { Button, IconButton } from './ui';

const MAX_NOTE_LENGTH = 400;

export interface PersonalNoteProps {
  /** Clave de persistencia: `track:<id>` o `place:<id>`. */
  noteKey: string;
  label?: string;
  placeholder?: string;
  className?: string;
}

/**
 * Editor compacto y discreto para guardar notas personales en canciones o lugares.
 * Se mantiene en reposo con un trazo mínimo para no competir con la música ni con los datos.
 */
export function PersonalNote({
  noteKey,
  label = 'Nota personal',
  placeholder = 'Anota qué te llamó la atención, una pista o dónde la descubriste.',
  className,
}: PersonalNoteProps) {
  const saved = useLibrary((s) => s.notes?.[noteKey]);
  const setNote = useLibrary((s) => s.setNote);
  const removeNote = useLibrary((s) => s.removeNote);

  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(saved?.text ?? '');
  const inputId = useId();
  const areaRef = useRef<HTMLTextAreaElement>(null);
  /** Lo escrito y aún sin guardar, con su clave: la ficha se desmonta al cambiar de canción. */
  const pending = useRef<{ key: string; text: string }>(null);
  /** Como estaba al abrir el editor, para que «Cancelar» deshaga también lo ya guardado solo. */
  const before = useRef('');

  const write = (key: string, text: string) => {
    const clean = text.trim().slice(0, MAX_NOTE_LENGTH);
    if (clean) setNote(key, clean);
    else removeNote(key);
  };
  const flush = () => {
    if (pending.current) write(pending.current.key, pending.current.text);
    pending.current = null;
  };
  const flushRef = useRef(flush);
  flushRef.current = flush;

  useEffect(() => {
    setEditing(false);
    return () => flushRef.current();
  }, [noteKey]);

  useEffect(() => {
    if (editing) areaRef.current?.focus();
  }, [editing]);

  const startEdit = () => {
    before.current = saved?.text ?? '';
    setDraft(before.current);
    setEditing(true);
  };

  const cancel = () => {
    pending.current = null;
    if ((saved?.text ?? '') !== before.current) write(noteKey, before.current);
    setEditing(false);
  };

  const save = () => {
    flush();
    setEditing(false);
  };

  const remove = () => {
    pending.current = null;
    removeNote(noteKey);
    setEditing(false);
  };

  if (editing) {
    return (
      <div className={className}>
        <div className="mb-1.5 flex items-baseline justify-between gap-3">
          <label htmlFor={inputId} className="text-label text-ink-2">{label}</label>
          <span className="num shrink-0 text-micro text-ink-3">{draft.length}/{MAX_NOTE_LENGTH}</span>
        </div>
        <textarea
          ref={areaRef}
          id={inputId}
          rows={3}
          maxLength={MAX_NOTE_LENGTH}
          value={draft}
          placeholder={placeholder}
          onChange={(e) => {
            const text = e.target.value.slice(0, MAX_NOTE_LENGTH);
            setDraft(text);
            pending.current = { key: noteKey, text };
          }}
          onBlur={flush}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.stopPropagation();
              cancel();
            } else if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
              e.preventDefault();
              save();
            }
          }}
          className="w-full resize-y rounded-lg border border-line-2 bg-surface px-3 py-2 text-label leading-relaxed text-ink placeholder:text-ink-3 focus:border-ink"
        />
        {/* Sin quitarle el foco al texto: si no, pulsar «Cancelar» guardaría antes de cancelar. */}
        <div className="mt-2 flex flex-wrap items-center gap-2" onMouseDown={(e) => e.preventDefault()}>
          <Button variant="secondary" size="sm" onClick={save}>Guardar</Button>
          <Button variant="ghost" size="sm" onClick={cancel}>Cancelar</Button>
          {(saved || before.current) && (
            <Button variant="ghost" size="sm" icon={<Trash2 size={13} aria-hidden />} onClick={remove} className="ml-auto text-danger hover:text-danger">
              Eliminar
            </Button>
          )}
        </div>
      </div>
    );
  }

  if (saved) {
    return (
      <div className={cx('flex items-start gap-3', className)}>
        <StickyNote size={14} aria-hidden className="mt-1 shrink-0 text-ink-3" />
        <div className="min-w-0 flex-1">
          <p className="whitespace-pre-wrap break-words text-label leading-relaxed text-ink">{saved.text}</p>
          <p className="num mt-1 text-micro text-ink-3">
            {label} · {formatAgo(saved.updatedAt)}
          </p>
        </div>
        <IconButton size="sm" label={`Editar ${label.toLowerCase()}`} onClick={startEdit}>
          <Pencil size={14} aria-hidden />
        </IconButton>
      </div>
    );
  }

  return (
    <div className={className}>
      <Button
        variant="ghost"
        size="sm"
        icon={<StickyNote size={13} aria-hidden />}
        onClick={startEdit}
        className="-ml-2.5 text-ink-3 hover:text-ink"
      >
        Añadir nota
      </Button>
    </div>
  );
}
