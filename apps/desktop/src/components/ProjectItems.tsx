import { useEffect, useMemo, useState, type DragEvent, type MouseEvent } from 'react';
import { binContents, binPath, projectBins, removeItems as previewRemoval } from '../engine/bins';
import { useCommands } from '../services/commandBus';
import { resolveWorkerUrl } from '../services/workerClient';
import { useConfirmStore } from '../store/confirmStore';
import { useEditorStore } from '../store/editorStore';
import type { MediaAsset, ProjectBin } from '../types/project';

const ITEMS = 'application/x-tlalne-items';

interface ProjectItemsProps {
  view: 'grid' | 'list';
  query: string;
  thumbScale: number;
  /** Carpeta que se ve en la vista de iconos y donde caen los medios nuevos. */
  binId: string | null;
  onOpenBin: (id: string | null) => void;
}

type Item = { bin: ProjectBin; asset?: undefined; depth: number } | { asset: MediaAsset; bin?: undefined; depth: number };
const idOf = (item: Item) => (item.bin ?? item.asset).id;

/** Medios, secuencias y carpetas del panel Proyecto. */
export function ProjectItems({ view, query, thumbScale, binId, onOpenBin }: ProjectItemsProps) {
  const project = useEditorStore((s) => s.project);
  const { addClipToTrack, createBin, moveToBin, openInSourceMonitor, openSequence, removeItems, renameItem, setStatusMessage } = useEditorStore.getState();
  const [selected, setSelected] = useState<string[]>([]);
  const [expanded, setExpanded] = useState<string[]>([]);
  const [editing, setEditing] = useState<string | null>(null);
  const [dropOn, setDropOn] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; item: Item | null } | null>(null);

  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    window.addEventListener('click', close);
    return () => window.removeEventListener('click', close);
  }, [menu]);

  const items = useMemo<Item[]>(() => {
    const q = query.trim().toLowerCase();
    // La búsqueda recorre todas las carpetas.
    if (q) {
      return [
        ...projectBins(project).filter((b) => b.name.toLowerCase().includes(q)).map((bin) => ({ bin, depth: 0 })),
        ...project.assets.filter((a) => a.name.toLowerCase().includes(q) || a.kind.includes(q)).map((asset) => ({ asset, depth: 0 })),
      ];
    }
    const walk = (id: string | null, depth: number): Item[] => {
      const { bins, assets } = binContents(project, id);
      return [
        ...bins.flatMap((bin): Item[] => [{ bin, depth }, ...(view === 'list' && expanded.includes(bin.id) ? walk(bin.id, depth + 1) : [])]),
        ...assets.map((asset): Item => ({ asset, depth })),
      ];
    };
    return walk(view === 'list' ? null : binId, 0);
  }, [project, query, view, binId, expanded]);

  const open = (item: Item) => {
    if (item.asset) {
      if (item.asset.sequenceId) openSequence(item.asset.sequenceId);
      else openInSourceMonitor(item.asset.id);
    } else if (view === 'list') toggle(item.bin.id);
    else onOpenBin(item.bin.id);
  };
  const toggle = (id: string) => setExpanded((all) => (all.includes(id) ? all.filter((x) => x !== id) : [...all, id]));

  const select = (e: MouseEvent, id: string) => {
    if (e.ctrlKey || e.metaKey) setSelected((all) => (all.includes(id) ? all.filter((x) => x !== id) : [...all, id]));
    else if (e.shiftKey && selected.length > 0) {
      const ids = items.map(idOf);
      const [from, to] = [ids.indexOf(selected[0]), ids.indexOf(id)].sort((a, b) => a - b);
      setSelected([selected[0], ...ids.slice(Math.max(0, from), to + 1).filter((x) => x !== selected[0])]);
    } else setSelected([id]);
  };

  const newBin = (parentId: string | null) => {
    const id = createBin(parentId);
    if (parentId) setExpanded((all) => [...all, parentId]);
    setSelected([id]);
    setEditing(id);
  };

  useCommands({ 'bin.new': () => newBin(view === 'grid' ? binId : null) });

  const remove = async (ids: string[]) => {
    if (ids.length === 0) return;
    const result = previewRemoval(useEditorStore.getState().project, ids);
    if ('error' in result) return setStatusMessage(result.error);
    if (result.clips > 0) {
      const answer = await useConfirmStore.getState().ask({
        title: 'Eliminar del proyecto',
        message: `Lo que vas a eliminar se usa en ${result.clips} clip(s) de tus secuencias, que también se quitarán. Los archivos de tu disco no se tocan.`,
        options: [{ id: 'cancel', label: 'Cancelar' }, { id: 'ok', label: 'Eliminar', primary: true }],
        cancelId: 'cancel',
      });
      if (answer !== 'ok') return;
    }
    removeItems(ids);
    setSelected([]);
  };

  /** Zona donde se sueltan medios y carpetas; `null` es la raíz. */
  const dropZone = (target: string | null) => ({
    onDragOver: (e: DragEvent) => {
      if (!e.dataTransfer.types.includes(ITEMS)) return;
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = 'move' as const;
      setDropOn(target ?? 'root');
    },
    onDragLeave: () => setDropOn(null),
    onDrop: (e: DragEvent) => {
      const data = e.dataTransfer.getData(ITEMS);
      setDropOn(null);
      if (!data) return;
      e.preventDefault();
      e.stopPropagation();
      moveToBin(JSON.parse(data) as string[], target);
    },
  });

  const startDrag = (e: DragEvent, item: Item) => {
    const id = idOf(item);
    const ids = selected.includes(id) ? selected : [id];
    e.dataTransfer.setData(ITEMS, JSON.stringify(ids));
    if (item.asset) e.dataTransfer.setData('application/x-tlalne-asset', JSON.stringify({ assetId: id, mode: 'both' }));
    e.dataTransfer.effectAllowed = 'copyMove';
  };

  const name = (item: Item, className: string) => {
    const { id, name: text } = item.bin ?? item.asset;
    if (editing !== id) return <div className={className}>{text}</div>;
    const finish = (value: string) => {
      if (value.trim() && value.trim() !== text) renameItem(id, value.trim());
      setEditing(null);
    };
    return (
      <input
        className="tl-select tl-item-rename"
        aria-label="Nombre"
        defaultValue={text}
        autoFocus
        onFocus={(e) => e.target.select()}
        onClick={(e) => e.stopPropagation()}
        onDoubleClick={(e) => e.stopPropagation()}
        onBlur={(e) => finish(e.target.value)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === 'Enter') e.currentTarget.blur();
          if (e.key === 'Escape') setEditing(null);
        }}
      />
    );
  };

  const icon = (item: Item, size: number) => {
    const asset = item.asset;
    const thumb = resolveWorkerUrl(asset?.thumbnailUrl ?? (asset?.kind === 'image' ? asset.streamUrl ?? asset.localObjectUrl : null));
    if (thumb) return <img loading="lazy" src={thumb} alt="" draggable={false} className={view === 'list' ? 'tl-asset-thumb' : undefined} />;
    if (item.bin) return <span className="tl-item-glyph" style={{ fontSize: size + 6 }}>📁</span>;
    if (item.asset?.sequenceId) return <span className="tl-item-glyph" style={{ fontSize: size + 4 }}>🎞</span>;
    return (
      <img
        src={item.asset?.kind === 'audio' ? './brand/icons/sonido.png' : './brand/icons/programacion.png'}
        alt=""
        className="dk-pixel-icon"
        style={{ width: size, height: size, objectFit: 'contain' }}
        draggable={false}
      />
    );
  };

  const common = (item: Item) => {
    const id = idOf(item);
    return {
      'data-item': id,
      'aria-selected': selected.includes(id),
      role: 'option',
      draggable: editing !== id,
      onDragStart: (e: DragEvent) => startDrag(e, item),
      onClick: (e: MouseEvent) => {
        e.stopPropagation();
        setMenu(null);
        select(e, id);
      },
      onDoubleClick: () => open(item),
      onContextMenu: (e: MouseEvent) => {
        e.preventDefault();
        e.stopPropagation();
        if (!selected.includes(id)) setSelected([id]);
        setMenu({ x: e.clientX, y: e.clientY, item });
      },
      ...(item.bin ? dropZone(item.bin.id) : {}),
    };
  };
  const state = (id: string) => `${selected.includes(id) ? 'selected' : ''} ${dropOn === id ? 'drop' : ''}`;
  const path = view === 'grid' && !query.trim() ? binPath(project, binId) : [];

  return (
    <div
      className={`tl-items ${dropOn === 'root' ? 'drop' : ''}`}
      tabIndex={0}
      role="listbox"
      aria-multiselectable
      aria-label="Contenido del proyecto"
      onClick={() => setSelected([])}
      onContextMenu={(e) => {
        e.preventDefault();
        setMenu({ x: e.clientX, y: e.clientY, item: null });
      }}
      onKeyDown={(e) => {
        if (selected.length === 0) return;
        const item = items.find((i) => idOf(i) === selected[0]);
        if (e.key === 'Delete' || e.key === 'Backspace') void remove(selected);
        else if (e.key === 'Enter' || e.key === 'F2') setEditing(selected[0]);
        else if (e.key === 'ArrowRight' && item?.bin) setExpanded((all) => [...new Set([...all, item.bin.id])]);
        else if (e.key === 'ArrowLeft' && item?.bin) setExpanded((all) => all.filter((x) => x !== item.bin.id));
        else return;
        // Estas teclas no deben llegar a la cronología.
        e.preventDefault();
        e.stopPropagation();
      }}
      {...dropZone(view === 'grid' ? binId : null)}
    >
      {path.length > 0 && (
        <nav className="tl-bin-path" aria-label="Carpeta abierta">
          <button type="button" className={dropOn === 'root' ? 'drop' : ''} {...dropZone(null)} onClick={() => onOpenBin(null)}>Proyecto</button>
          {path.map((b) => (
            <button key={b.id} type="button" {...dropZone(b.id)} onClick={() => onOpenBin(b.id)}>› {b.name}</button>
          ))}
        </nav>
      )}
      {items.length === 0 && (query.trim() || path.length > 0) && <p className="tl-items-empty">{query.trim() ? 'Nada coincide con la búsqueda.' : 'Carpeta vacía: arrastra medios aquí.'}</p>}

      {view === 'grid' ? (
        <div className="tl-asset-grid" style={{ gridTemplateColumns: `repeat(auto-fill, minmax(${thumbScale}px, 1fr))` }}>
          {items.map((item) => (
            <div key={idOf(item)} className={`tl-asset-card ${state(idOf(item))}`} title={item.bin ? 'Doble clic: abrir la carpeta' : `${item.asset.name}\nDoble clic: abrir · Arrastrar: colocar en Cronología`} {...common(item)}>
              <div className="tl-asset-card-thumb">
                {icon(item, 22)}
                <span className="tl-asset-card-dur">{item.asset ? `${item.asset.durationSec.toFixed(1)}s` : count(project, item.bin.id)}</span>
                {item.asset && (
                  <button type="button" className="tl-asset-card-add" title="Insertar en la cronología" onClick={(e) => { e.stopPropagation(); addClipToTrack(item.asset.id); }}>
                    +
                  </button>
                )}
              </div>
              {name(item, 'tl-asset-card-name')}
            </div>
          ))}
        </div>
      ) : (
        <div className="tl-asset-list">
          {items.map((item) => (
            <div key={idOf(item)} className={`tl-asset-item ${item.bin ? 'tl-asset-item--bin' : ''} ${state(idOf(item))}`} style={{ marginLeft: item.depth * 16 }} {...common(item)}>
              {item.bin ? (
                <button type="button" className="tl-item-twist" aria-label={expanded.includes(item.bin.id) ? 'Cerrar carpeta' : 'Abrir carpeta'} onClick={(e) => { e.stopPropagation(); toggle(item.bin.id); }} onDoubleClick={(e) => e.stopPropagation()}>
                  {expanded.includes(item.bin.id) ? '▾' : '▸'} 📁
                </button>
              ) : (
                <div className="tl-asset-thumb">{icon(item, 18)}</div>
              )}
              <div className="tl-asset-meta">
                {name(item, 'tl-asset-name')}
                <div className="tl-asset-sub">
                  {item.asset ? `${item.asset.durationSec.toFixed(1)}s${item.asset.width && item.asset.height ? ` · ${item.asset.width}×${item.asset.height}` : ''}` : count(project, item.bin.id)}
                </div>
              </div>
              {item.asset && (
                <button type="button" className="tl-mini-btn" title="Añadir a la cronología" onClick={(e) => { e.stopPropagation(); addClipToTrack(item.asset.id); }}>
                  + TL
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      {menu && (
        <div className="tl-ctx-menu" style={{ left: Math.min(menu.x, window.innerWidth - 210), top: Math.min(menu.y, window.innerHeight - 190) }}>
          {menu.item && <button type="button" onClick={() => open(menu.item!)}>{menu.item.asset?.sequenceId ? 'Abrir en la cronología' : menu.item.bin ? 'Abrir carpeta' : 'Abrir en Origen'}</button>}
          <button type="button" onClick={() => newBin(menu.item?.bin?.id ?? (view === 'grid' ? binId : null))}>Nueva carpeta</button>
          {menu.item && (
            <>
              <button type="button" onClick={() => setEditing(idOf(menu.item!))}>Cambiar nombre (Intro)</button>
              <hr />
              <button type="button" className="danger" onClick={() => void remove(selected)}>Eliminar (Supr)</button>
            </>
          )}
        </div>
      )}
    </div>
  );
}

function count(project: Parameters<typeof binContents>[0], id: string): string {
  const { bins, assets } = binContents(project, id);
  const n = bins.length + assets.length;
  return n === 1 ? '1 elemento' : `${n} elementos`;
}
