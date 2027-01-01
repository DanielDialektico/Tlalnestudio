import { useEffect } from 'react';
import { useConfirmStore } from '../store/confirmStore';

export function ConfirmModal() {
  const request = useConfirmStore((s) => s.request);
  const answer = useConfirmStore((s) => s.answer);
  const setInput = useConfirmStore((s) => s.setInput);

  useEffect(() => {
    if (!request?.cancelId) return;
    const cancelId = request.cancelId;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') answer(cancelId);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [request, answer]);

  if (!request) return null;

  return (
    <div className="tl-modal-backdrop" role="alertdialog" aria-modal="true" aria-label={request.title}>
      <div className="tl-modal" style={{ width: 'min(460px, 94vw)' }}>
        <span className="dk-tab dk-tab--oro">{request.title}</span>
        <p style={{ fontSize: 13, color: 'var(--texto-suave)', margin: '14px 0 18px' }}>{request.message}</p>
        {request.input && (
          <input
            className="tl-select"
            style={{ width: '100%', marginBottom: 16 }}
            aria-label={request.input.label}
            defaultValue={request.input.value}
            autoFocus
            onFocus={(e) => e.target.select()}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              const primary = request.options.find((o) => o.primary);
              if (e.key === 'Enter' && primary) answer(primary.id);
            }}
          />
        )}
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          {request.options.map((o) => (
            <button
              key={o.id}
              type="button"
              autoFocus={o.primary && !request.input}
              className={o.primary ? 'dk-btn-primary' : 'dk-btn-ghost'}
              onClick={() => answer(o.id)}
            >
              {o.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
