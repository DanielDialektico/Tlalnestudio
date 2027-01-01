import { create } from 'zustand';

export interface ConfirmOption {
  id: string;
  label: string;
  primary?: boolean;
}

export interface ConfirmRequest {
  title: string;
  message: string;
  options: ConfirmOption[];
  /** Campo de texto; lo escrito queda en `lastInput`. */
  input?: { label: string; value: string };
  /** Respuesta al pulsar Esc; sin ella hay que elegir una opción. */
  cancelId?: string;
}

interface ConfirmState {
  request: ConfirmRequest | null;
  lastInput: string;
  setInput: (value: string) => void;
  ask: (request: ConfirmRequest) => Promise<string>;
  answer: (id: string) => void;
}

let resolveCurrent: ((id: string) => void) | null = null;

export const useConfirmStore = create<ConfirmState>((set, get) => ({
  request: null,
  lastInput: '',
  setInput: (lastInput) => set({ lastInput }),
  ask: (request) => {
    // Solo hay un aviso a la vez: el anterior se cancela.
    const previous = get().request;
    if (previous) get().answer(previous.cancelId ?? '');
    return new Promise<string>((resolve) => {
      resolveCurrent = resolve;
      set({ request, lastInput: request.input?.value ?? '' });
    });
  },
  answer: (id) => {
    const resolve = resolveCurrent;
    resolveCurrent = null;
    set({ request: null });
    resolve?.(id);
  },
}));
