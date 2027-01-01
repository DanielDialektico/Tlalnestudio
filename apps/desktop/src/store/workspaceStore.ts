import { create } from 'zustand';

/** Disposición del modo Editar: medidas de los paneles y qué pestaña abre cada zona. */
export interface WorkspaceLayout {
  binWidth: number;
  propsWidth: number;
  bottomHeight: number;
  colorHeight: number;
  sourceTab: 'source' | 'controls';
  inspectorTab: 'effects' | 'audio' | 'subtitles' | 'matting';
}

export interface Workspace {
  id: string;
  name: string;
  builtin?: boolean;
  saved: WorkspaceLayout;
}

const BASE: WorkspaceLayout = { binWidth: 310, propsWidth: 330, bottomHeight: 325, colorHeight: 275, sourceTab: 'source', inspectorTab: 'effects' };

const BUILTIN: Workspace[] = [
  { id: 'editing', name: 'Edición', builtin: true, saved: BASE },
  { id: 'effects', name: 'Efectos', builtin: true, saved: { ...BASE, sourceTab: 'controls' } },
  { id: 'audio', name: 'Audio', builtin: true, saved: { ...BASE, bottomHeight: 420, inspectorTab: 'audio' } },
  { id: 'subtitles', name: 'Subtítulos', builtin: true, saved: { ...BASE, propsWidth: 400, inspectorTab: 'subtitles' } },
  { id: 'ai', name: 'IA Fondo', builtin: true, saved: { ...BASE, inspectorTab: 'matting' } },
];

const STORAGE_KEY = 'tlalnestudio.workspaces';

interface Persisted {
  currentId: string;
  /** Cambios sin guardar de cada espacio: vuelven al abrirlo de nuevo, como en Premiere. */
  edited: Record<string, WorkspaceLayout>;
  /** Diseños guardados por la persona, incluidos los que sustituyen a uno de fábrica. */
  custom: { id: string; name: string; saved: WorkspaceLayout }[];
}

interface WorkspaceState {
  currentId: string;
  workspaces: Workspace[];
  edited: Record<string, WorkspaceLayout>;
  select: (id: string) => void;
  setLayout: (patch: Partial<WorkspaceLayout>) => void;
  /** Vuelve al diseño guardado. */
  reset: () => void;
  save: () => void;
  saveAs: (name: string) => void;
  /** Quita uno propio; a uno de fábrica le devuelve su diseño original. */
  remove: (id: string) => void;
}

const num = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(600, Math.max(180, v)) : fallback);
function readLayout(raw: unknown): WorkspaceLayout {
  const l = (raw ?? {}) as Partial<WorkspaceLayout>;
  return {
    binWidth: num(l.binWidth, BASE.binWidth),
    propsWidth: num(l.propsWidth, BASE.propsWidth),
    bottomHeight: num(l.bottomHeight, BASE.bottomHeight),
    colorHeight: num(l.colorHeight, BASE.colorHeight),
    sourceTab: l.sourceTab === 'controls' ? 'controls' : 'source',
    inspectorTab: ['effects', 'audio', 'subtitles', 'matting'].includes(l.inspectorTab ?? '') ? l.inspectorTab! : 'effects',
  };
}

function load(): Pick<WorkspaceState, 'currentId' | 'workspaces' | 'edited'> {
  let raw: Partial<Persisted> = {};
  try {
    raw = (JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') as Partial<Persisted> | null) ?? {};
  } catch {
    // Sin almacenamiento o con datos dañados se usan los de fábrica.
  }
  const custom = (Array.isArray(raw.custom) ? raw.custom : []).filter((w) => typeof w?.id === 'string' && typeof w.name === 'string');
  const own = new Map(custom.map((w) => [w.id, readLayout(w.saved)]));
  const workspaces = [
    ...BUILTIN.map((w) => ({ ...w, saved: own.get(w.id) ?? w.saved })),
    ...custom.filter((w) => !BUILTIN.some((b) => b.id === w.id)).map((w) => ({ id: w.id, name: w.name, saved: readLayout(w.saved) })),
  ];
  const known = (id: string) => workspaces.some((w) => w.id === id);
  return {
    workspaces,
    currentId: typeof raw.currentId === 'string' && known(raw.currentId) ? raw.currentId : 'editing',
    edited: Object.fromEntries(Object.entries(raw.edited ?? {}).filter(([id]) => known(id)).map(([id, l]) => [id, readLayout(l)])),
  };
}

const without = <T,>(map: Record<string, T>, id: string) => Object.fromEntries(Object.entries(map).filter(([key]) => key !== id));

export const useWorkspaceStore = create<WorkspaceState>((set) => ({
  ...load(),
  select: (currentId) => set({ currentId }),
  setLayout: (patch) => set((s) => ({ edited: { ...s.edited, [s.currentId]: { ...currentLayout(s), ...patch } } })),
  reset: () => set((s) => ({ edited: without(s.edited, s.currentId) })),
  save: () =>
    set((s) => ({
      workspaces: s.workspaces.map((w) => (w.id === s.currentId ? { ...w, saved: currentLayout(s) } : w)),
      edited: without(s.edited, s.currentId),
    })),
  saveAs: (name) =>
    set((s) => {
      // Con el nombre de uno propio se sustituye, como al guardar un archivo.
      const same = s.workspaces.find((w) => !w.builtin && w.name.toLowerCase() === name.toLowerCase());
      const id = same?.id ?? `ws_${Date.now().toString(36)}`;
      const own = { id, name, saved: currentLayout(s) };
      return {
        currentId: id,
        workspaces: same ? s.workspaces.map((w) => (w.id === id ? own : w)) : [...s.workspaces, own],
        edited: without(without(s.edited, s.currentId), id),
      };
    }),
  remove: (id) =>
    set((s) => {
      const factory = BUILTIN.find((w) => w.id === id);
      return {
        workspaces: factory ? s.workspaces.map((w) => (w.id === id ? factory : w)) : s.workspaces.filter((w) => w.id !== id),
        edited: without(s.edited, id),
        currentId: factory || s.currentId !== id ? s.currentId : 'editing',
      };
    }),
}));

export function currentLayout(s: Pick<WorkspaceState, 'currentId' | 'workspaces' | 'edited'>): WorkspaceLayout {
  return s.edited[s.currentId] ?? s.workspaces.find((w) => w.id === s.currentId)?.saved ?? BASE;
}

useWorkspaceStore.subscribe((s) => {
  const custom = s.workspaces.filter((w) => !w.builtin || w.saved !== BUILTIN.find((b) => b.id === w.id)?.saved);
  const data: Persisted = { currentId: s.currentId, edited: s.edited, custom: custom.map(({ id, name, saved }) => ({ id, name, saved })) };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch {
    // Sin almacenamiento, los cambios duran hasta cerrar.
  }
});
