import { useState, type DragEvent } from 'react';
import { CATALOG_ROOTS, EFFECT_CATALOG, searchCatalog, type CatalogItem } from '../engine/effects/catalog';
import { useEditorStore } from '../store/editorStore';
import { EffectPreview } from './EffectPreview';

const FAVORITES_KEY = 'tlalnestudio.effects.favorites.v1';
export const EFFECT_MIME = 'application/x-tlalne-effect';

function loadFavorites(): string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(FAVORITES_KEY) ?? '[]');
    return Array.isArray(saved) ? saved.filter((v): v is string => typeof v === 'string') : [];
  } catch {
    return [];
  }
}

/** Panel Efectos: buscador y carpetas como en Premiere; se arrastra a un clip o se aplica con doble clic. */
export function EffectsPanel() {
  const applyEffect = useEditorStore((s) => s.applyCatalogEffect);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<Set<string>>(() => new Set(['Efectos de vídeo', 'Transiciones de vídeo']));
  const [favorites, setFavorites] = useState(loadFavorites);
  const [preview, setPreview] = useState<{ item: CatalogItem; row: HTMLElement } | null>(null);
  const playing = useEditorStore((s) => s.isPlaying);

  const toggle = (key: string) =>
    setOpen((cur) => {
      const next = new Set(cur);
      if (!next.delete(key)) next.add(key);
      return next;
    });
  const toggleFavorite = (id: string) => {
    const next = favorites.includes(id) ? favorites.filter((f) => f !== id) : [...favorites, id];
    setFavorites(next);
    try {
      localStorage.setItem(FAVORITES_KEY, JSON.stringify(next));
    } catch {
      // Sin espacio o en modo privado: el favorito dura lo que la sesión.
    }
  };

  const renderItem = (item: CatalogItem) => (
    <div
      key={item.id}
      className="tl-fx-item"
      role="button"
      tabIndex={0}
      draggable
      aria-description={item.description}
      onMouseEnter={(e) => setPreview({ item, row: e.currentTarget })}
      onMouseLeave={() => setPreview(null)}
      onFocus={(e) => { if (e.currentTarget === e.target && e.target.matches(':focus-visible')) setPreview({ item, row: e.currentTarget }); }}
      onBlur={() => setPreview(null)}
      onDragStart={(e: DragEvent) => {
        setPreview(null);
        e.dataTransfer.setData(EFFECT_MIME, item.id);
        e.dataTransfer.effectAllowed = 'copy';
      }}
      onDoubleClick={() => { setPreview(null); applyEffect(item.id); }}
      onKeyDown={(e) => {
        if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault();
          e.stopPropagation();
          if (!e.repeat) applyEffect(item.id);
        }
      }}
    >
      <span>{item.name}</span>
      <button
        type="button"
        className={`tl-fx-star ${favorites.includes(item.id) ? 'active' : ''}`}
        aria-label={`${favorites.includes(item.id) ? 'Quitar de' : 'Agregar a'} favoritos: ${item.name}`}
        aria-pressed={favorites.includes(item.id)}
        onKeyDown={(e) => e.stopPropagation()}
        onClick={() => toggleFavorite(item.id)}
        onDoubleClick={(e) => e.stopPropagation()}
      >
        ★
      </button>
    </div>
  );

  const renderFolder = (key: string, label: string, level: number, children: () => React.ReactNode) => (
    <div key={key}>
      <button type="button" className="tl-fx-folder" style={{ paddingLeft: 4 + level * 12 }} aria-expanded={open.has(key)} onClick={() => toggle(key)} onKeyDown={(e) => e.stopPropagation()}>
        {open.has(key) ? '▾' : '▸'} {label}
      </button>
      {open.has(key) && <div style={{ paddingLeft: level * 12 }}>{children()}</div>}
    </div>
  );

  const found = searchCatalog(query);
  return (
    <div>
      {preview && !playing && <EffectPreview key={preview.item.id} {...preview} />}
      <input
        type="search"
        className="tl-select"
        style={{ width: '100%', marginBottom: 6 }}
        placeholder="Buscar efectos y transiciones"
        aria-label="Buscar en Efectos"
        value={query}
        onChange={(e) => { setPreview(null); setQuery(e.target.value); }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && query.trim() && found.length === 1 && !e.repeat) applyEffect(found[0].id);
        }}
      />
      {query.trim() && found.length > 0 && (
        <div role="status" style={{ color: 'var(--gris)', fontSize: 11, marginBottom: 4 }}>
          {found.length === 1 ? '1 resultado · Intro para aplicar' : `${found.length} resultados`}
        </div>
      )}
      {query.trim() ? (
        found.length > 0 ? found.map(renderItem) : <p style={{ color: 'var(--gris)', fontSize: 12 }}>No hay efectos con ese nombre.</p>
      ) : (
        <>
          {favorites.length > 0 &&
            renderFolder('Favoritos', 'Favoritos', 0, () => EFFECT_CATALOG.filter((i) => favorites.includes(i.id)).map(renderItem))}
          {CATALOG_ROOTS.map((root) => {
            const items = EFFECT_CATALOG.filter((i) => i.root === root);
            return renderFolder(root, root, 0, () =>
              [...new Set(items.map((i) => i.folder))].sort((a, b) => a.localeCompare(b, 'es')).map((folder) =>
                renderFolder(`${root}/${folder}`, folder, 1, () => items.filter((i) => i.folder === folder).map(renderItem))
              )
            );
          })}
        </>
      )}
    </div>
  );
}
