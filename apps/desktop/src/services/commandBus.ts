import { useEffect, useRef } from 'react';

/**
 * Órdenes que un atajo o un menú pide a un panel sin conocerlo: cada panel registra
 * las suyas mientras está en pantalla.
 */
type Handler = (arg?: unknown) => void;
const handlers = new Map<string, Handler[]>();

/** Ejecuta la orden en el último panel que la registró; `false` si ninguno está en pantalla. */
export function runCommand(name: string, arg?: unknown): boolean {
  const handler = handlers.get(name)?.at(-1);
  if (!handler) return false;
  handler(arg);
  return true;
}

export function registerCommand(name: string, handler: Handler): () => void {
  handlers.set(name, [...(handlers.get(name) ?? []), handler]);
  return () => {
    handlers.set(name, (handlers.get(name) ?? []).filter((h) => h !== handler));
  };
}

/** Registra las órdenes de un panel; siempre se ejecuta la versión del último render. */
export function useCommands(commands: Record<string, Handler>) {
  const latest = useRef(commands);
  latest.current = commands;
  const names = Object.keys(commands).join(' ');
  useEffect(() => {
    const undo = names.split(' ').map((name) => registerCommand(name, (arg) => latest.current[name]?.(arg)));
    return () => undo.forEach((off) => off());
  }, [names]);
}
