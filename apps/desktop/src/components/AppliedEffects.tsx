import { effectDefaults } from '../engine/effectOps';
import { moveEffect, removeEffect, resetEffect, toggleEffect, withStack } from '../engine/effects/stack';
import { stackEffect } from '../engine/effects/stackEffects';
import { runCommand } from '../services/commandBus';
import { runShortcutAction } from '../hooks/useShortcuts';
import { useEditorStore } from '../store/editorStore';
import type { TimelineClip } from '../types/project';

/** Propiedades > Efectos: lo aplicado al clip, en orden, con interruptor, restablecer y reordenar. */
export function AppliedEffects({ clip, title = 'Efectos aplicados' }: { clip: TimelineClip; title?: string }) {
  const editEffects = useEditorStore((s) => s.editEffects);
  const stack = withStack(clip).effectStack;
  return (
    <div className="tl-section">
      <h3 className="tl-section-title">{title}</h3>
      {stack.length === 0 && <p style={{ color: 'var(--gris)', fontSize: 12 }}>Este clip no tiene efectos. Arrástralos desde el panel Efectos o aplícalos con doble clic.</p>}
      {stack.map((entry, i) => {
        const def = stackEffect(entry.type);
        if (!def) return null;
        return (
          <div key={entry.id} className="tl-applied-fx">
            <input type="checkbox" checked={entry.enabled} aria-label={`Activar ${def.name}`} onChange={() => editEffects(clip.id, (c) => toggleEffect(c, entry.id))} />
            <span style={{ flex: 1, color: entry.enabled ? undefined : 'var(--gris)' }}>
              {def.name}
              {entry.params.maskShape && entry.type !== 'mask' ? ' · con máscara' : ''}
            </span>
            <button type="button" className="tl-fxc-icon" disabled={i === 0} aria-label={`Subir ${def.name}`} title="Subir" onClick={() => editEffects(clip.id, (c) => moveEffect(c, entry.id, i - 1))}>▴</button>
            <button type="button" className="tl-fxc-icon" disabled={i === stack.length - 1} aria-label={`Bajar ${def.name}`} title="Bajar" onClick={() => editEffects(clip.id, (c) => moveEffect(c, entry.id, i + 1))}>▾</button>
            <button type="button" className="tl-fxc-icon" aria-label={`Restablecer ${def.name}`} title="Restablecer" onClick={() => editEffects(clip.id, (c) => resetEffect(c, entry.id, { ...effectDefaults(def.type) }))}>↺</button>
            <button type="button" className="tl-fxc-icon" aria-label={`Quitar ${def.name}`} title="Quitar" onClick={() => editEffects(clip.id, (c) => removeEffect(c, entry.id))}>✕</button>
          </div>
        );
      })}
      <div style={{ display: 'flex', gap: 4, marginTop: 8 }}>
        <button type="button" className="tl-mini-btn" onClick={() => runShortcutAction('panelEffects')}>Agregar efecto</button>
        <button type="button" className="tl-mini-btn" onClick={() => runCommand('source.tab', 'controls')}>Controles de efectos</button>
      </div>
    </div>
  );
}
