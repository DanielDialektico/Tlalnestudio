import { useEffect, useRef, useState } from 'react';
import { EFFECT_CATALOG, type CatalogItem } from '../engine/effects/catalog';
import { runShortcutAction } from '../hooks/useShortcuts';
import { runCommand } from '../services/commandBus';
import { getSelectedIds, useEditorStore } from '../store/editorStore';
import { formatCombo, useShortcutsStore, type ShortcutAction } from '../store/shortcutsStore';
import { GRAPHIC_TEMPLATES } from '../types/project';

type Entry =
  | '-'
  | { heading: string }
  | { label: string; action: ShortcutAction }
  | { label: string; run: () => void };

const S = () => useEditorStore.getState();
const act = (label: string, action: ShortcutAction): Entry => ({ label, action });
const cmd = (label: string, name: string, arg?: unknown): Entry => ({ label, run: () => void runCommand(name, arg) });

/** Efectos de una rama del catálogo, para aplicarlos sin abrir el panel Efectos. */
const effects = (root: CatalogItem['root']): Entry[] => {
  const items = EFFECT_CATALOG.filter((i) => i.root === root);
  const folders = [...new Set(items.map((i) => i.folder))].sort((a, b) => a.localeCompare(b, 'es'));
  return folders.flatMap((folder) => [
    { heading: folder },
    ...items.filter((i) => i.folder === folder).map((i) => ({ label: i.name, run: () => S().applyCatalogEffect(i.id) })),
  ]);
};

/** Mismos menús y nombres que Premiere, solo con comandos que ya funcionan. */
const MENUS: { label: string; items: Entry[] }[] = [
  {
    label: 'Archivo',
    items: [
      cmd('Nuevo proyecto', 'project.new'), act('Abrir proyecto…', 'openProject'), '-',
      act('Guardar', 'save'), act('Guardar como…', 'saveAs'), '-',
      act('Nueva carpeta', 'newBin'),
      { label: 'Nueva secuencia', run: () => S().createSequence() },
      { label: 'Nueva capa de ajuste', run: () => S().addAdjustmentLayer() }, '-',
      act('Importar…', 'importMedia'), act('Exportar medios…', 'exportMedia'),
      cmd('Exportar a Premiere (.xml)', 'project.interop', 'xml'), cmd('Exportar a OpenTimelineIO (.otio)', 'project.interop', 'otio'), cmd('Exportar EDL (.edl)', 'project.interop', 'edl'),
    ],
  },
  {
    label: 'Edición',
    items: [
      act('Deshacer', 'undo'), act('Rehacer', 'redo'), '-',
      act('Cortar', 'cut'), act('Copiar', 'copy'), act('Pegar', 'paste'), act('Pegar insertar', 'pasteInsert'), act('Pegar atributos', 'pasteAttributes'),
      { label: 'Eliminar atributos', run: () => S().removeAttributes(getSelectedIds(S())) },
      { label: 'Duplicar', run: () => S().duplicateClips(getSelectedIds(S())) }, '-',
      act('Borrar', 'deleteClip'), act('Eliminar rizo', 'rippleDelete'), '-',
      act('Seleccionar todo', 'selectAll'), act('Anular selección', 'deselectAll'), '-',
      cmd('Métodos abreviados de teclado…', 'app.shortcuts'),
    ],
  },
  {
    label: 'Clip',
    items: [
      act('Velocidad/duración…', 'speedDialog'), act('Ganancia de audio…', 'audioGain'), act('Habilitar', 'toggleEnabled'), act('Vincular o desvincular', 'unlink'), '-',
      act('Añadir Congelar fotograma', 'freezeFrame'),
      { label: 'Ajustar a fotograma', run: () => S().applyCatalogEffect('fit-frame') },
      { label: 'Rellenar marco', run: () => S().applyCatalogEffect('fill-frame') }, '-',
      { label: 'Anidar', run: () => S().nestSelection() }, '-',
      act('Insertar', 'insert'), act('Sobrescribir', 'overwrite'),
    ],
  },
  {
    label: 'Secuencia',
    items: [
      act('Añadir edición', 'splitPlayhead'), act('Añadir edición a todas las pistas', 'splitAll'), act('Ampliar la edición hasta el cabezal', 'extendEdit'), '-',
      act('Recortar el inicio con rizo', 'trimStartToPlayhead'), act('Recortar el final con rizo', 'trimEndToPlayhead'), '-',
      act('Levantar', 'lift'), act('Extraer', 'extract'), '-',
      act('Aplicar transición de vídeo', 'defaultVideoTransition'), act('Aplicar transición de audio', 'defaultAudioTransition'), '-',
      act('Acercar', 'zoomIn'), act('Alejar', 'zoomOut'), act('Ver toda la secuencia', 'zoomFit'), act('Imán', 'toggleSnap'), '-',
      act('Aumentar la altura de las pistas', 'trackTaller'), act('Reducir la altura de las pistas', 'trackShorter'), { label: 'Restablecer la altura de las pistas', run: () => S().setTrackHeight(null) }, '-',
      { label: 'Añadir pista de vídeo', run: () => S().addTrack('video') }, { label: 'Añadir pista de audio', run: () => S().addTrack('audio') },
    ],
  },
  {
    label: 'Marcadores',
    items: [
      act('Marcar entrada', 'markIn'), act('Marcar salida', 'markOut'), act('Marcar clip o selección', 'markSelection'), '-',
      act('Ir a la entrada', 'goIn'), act('Ir a la salida', 'goOut'), act('Borrar entrada y salida', 'clearInOut'), '-',
      act('Añadir marcador', 'addMarker'), act('Ir al marcador siguiente', 'nextMarker'), act('Ir al marcador anterior', 'prevMarker'),
    ],
  },
  { label: 'Efectos', items: [act('Abrir el panel Efectos', 'panelEffects'), '-', ...effects('Efectos de vídeo'), '-', ...effects('Efectos de audio')] },
  { label: 'Gráficos', items: GRAPHIC_TEMPLATES.map((t) => ({ label: t.label, run: () => S().addOverlayFromTemplate(t.kind) })) },
  {
    label: 'Ventana',
    items: [
      cmd('Restablecer el espacio de trabajo', 'workspace.reset'), cmd('Guardar cambios en este espacio de trabajo', 'workspace.save'),
      cmd('Guardar como espacio de trabajo nuevo…', 'workspace.saveAs'), cmd('Eliminar espacio de trabajo…', 'workspace.remove'), '-',
      act('Importar', 'modeImport'), act('Editar', 'modeEdit'), act('Color', 'modeColor'), act('Exportar', 'modeExport'), '-',
      act('Proyecto', 'panelProject'), act('Origen', 'panelSource'), act('Cronología', 'panelTimeline'), act('Programa', 'panelProgram'),
      act('Controles de efectos', 'panelEffectControls'), act('Efectos', 'panelEffects'), '-', act('Monitor a pantalla completa', 'fullscreen'),
    ],
  },
  { label: 'Ayuda', items: [cmd('Métodos abreviados de teclado…', 'app.shortcuts')] },
];

export function MenuBar() {
  const bindings = useShortcutsStore((s) => s.bindings);
  const [open, setOpen] = useState<number | null>(null);
  const bar = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (open === null) return;
    const close = (e: PointerEvent) => {
      if (!bar.current?.contains(e.target as Node)) setOpen(null);
    };
    window.addEventListener('pointerdown', close, true);
    return () => window.removeEventListener('pointerdown', close, true);
  }, [open]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (open === null) return;
    // Con un menú abierto, las teclas lo recorren y no llegan a la cronología.
    e.stopPropagation();
    const focusables = [...(bar.current?.querySelectorAll<HTMLElement>('[role=menuitem][data-entry]') ?? [])];
    const at = focusables.indexOf(document.activeElement as HTMLElement);
    if (e.key === 'Escape') setOpen(null);
    else if (e.key === 'ArrowDown') focusables[(at + 1) % focusables.length]?.focus();
    else if (e.key === 'ArrowUp') focusables[(at - 1 + focusables.length) % focusables.length]?.focus();
    else if (e.key === 'ArrowRight') setOpen((open + 1) % MENUS.length);
    else if (e.key === 'ArrowLeft') setOpen((open - 1 + MENUS.length) % MENUS.length);
    else return;
    e.preventDefault();
  };

  return (
    <nav ref={bar} className="tl-menubar" role="menubar" aria-label="Menús" onKeyDown={onKeyDown}>
      {MENUS.map((menu, index) => (
        <div key={menu.label} style={{ position: 'relative' }}>
          <button
            type="button"
            role="menuitem"
            aria-haspopup="true"
            aria-expanded={open === index}
            className={`tl-menubar-btn ${open === index ? 'active' : ''}`}
            onClick={() => setOpen(open === index ? null : index)}
            onPointerEnter={() => open !== null && setOpen(index)}
          >
            {menu.label}
          </button>
          {open === index && (
            <div className="tl-ctx-menu tl-menu dk-scrollbar" role="menu">
              {menu.items.map((item, i) =>
                item === '-' ? (
                  <hr key={i} />
                ) : 'heading' in item ? (
                  <div key={i} className="tl-menu-heading">{item.heading}</div>
                ) : (
                  <button
                    key={i}
                    type="button"
                    role="menuitem"
                    data-entry
                    onClick={() => {
                      setOpen(null);
                      if ('action' in item) runShortcutAction(item.action);
                      else item.run();
                    }}
                  >
                    <span>{item.label}</span>
                    {'action' in item && bindings[item.action] && <kbd>{formatCombo(bindings[item.action])}</kbd>}
                  </button>
                )
              )}
            </div>
          )}
        </div>
      ))}
    </nav>
  );
}
