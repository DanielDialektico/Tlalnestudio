import { useCommands } from '../services/commandBus';
import { useConfirmStore } from '../store/confirmStore';
import { useEditorStore } from '../store/editorStore';
import { useWorkspaceStore } from '../store/workspaceStore';

const ACTIONS: Record<string, string> = {
  reset: 'Restablecer en el diseño guardado',
  save: 'Guardar cambios en este espacio',
  saveAs: 'Guardar como espacio nuevo…',
  remove: 'Eliminar espacio de trabajo…',
};

/** Selector de espacios de trabajo con las mismas órdenes que el de Premiere. */
export function WorkspaceSelect() {
  const { currentId, workspaces, edited, select } = useWorkspaceStore();
  const current = workspaces.find((w) => w.id === currentId);

  const run = async (action: string) => {
    const store = useWorkspaceStore.getState();
    const { ask } = useConfirmStore.getState();
    const say = useEditorStore.getState().setStatusMessage;
    if (action === 'reset') {
      store.reset();
      say(`Espacio restablecido: ${current?.name}`);
    } else if (action === 'save') {
      store.save();
      say(`Espacio guardado: ${current?.name}`);
    } else if (action === 'saveAs') {
      const answer = await ask({
        title: 'Guardar espacio de trabajo',
        message: 'Se guardan las medidas de los paneles y la pestaña con la que abre cada zona.',
        input: { label: 'Nombre', value: `Espacio ${workspaces.filter((w) => !w.builtin).length + 1}` },
        options: [{ id: 'cancel', label: 'Cancelar' }, { id: 'ok', label: 'Guardar', primary: true }],
        cancelId: 'cancel',
      });
      const name = useConfirmStore.getState().lastInput.trim();
      if (answer === 'ok' && name) {
        store.saveAs(name);
        say(`Espacio guardado: ${name}`);
      }
    } else if (action === 'remove') {
      if (current?.builtin) return say('Los espacios de fábrica no se eliminan: elige uno creado por ti');
      const answer = await ask({
        title: 'Eliminar espacio de trabajo',
        message: `¿Eliminar «${current?.name}»? No se puede deshacer.`,
        options: [{ id: 'cancel', label: 'Cancelar' }, { id: 'ok', label: 'Eliminar', primary: true }],
        cancelId: 'cancel',
      });
      if (answer === 'ok') store.remove(currentId);
    }
  };

  useCommands(Object.fromEntries(Object.keys(ACTIONS).map((a) => [`workspace.${a}`, () => void run(a)])));

  return (
    <select
      className="tl-select tl-subws-select"
      aria-label="Espacio de trabajo"
      value={currentId}
      onChange={(e) => (e.target.value in ACTIONS ? void run(e.target.value) : select(e.target.value))}
    >
      <optgroup label="Espacios de trabajo">
        {workspaces.map((w) => (
          <option key={w.id} value={w.id}>{w.name}{edited[w.id] ? ' *' : ''}</option>
        ))}
      </optgroup>
      <optgroup label="Este espacio">
        {Object.entries(ACTIONS).filter(([id]) => id !== 'remove' || !current?.builtin).map(([id, label]) => (
          <option key={id} value={id}>{label}</option>
        ))}
      </optgroup>
    </select>
  );
}
