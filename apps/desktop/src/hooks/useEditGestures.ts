import { useEffect } from 'react';
import { useEditorStore } from '../store/editorStore';

const TEXT_INPUTS = new Set(['text', 'search', 'number', 'color']);

function isField(el: EventTarget | null): boolean {
  if (el instanceof HTMLTextAreaElement) return true;
  return el instanceof HTMLInputElement && TEXT_INPUTS.has(el.type);
}

/**
 * Agrupa cada interacción continua en un solo paso de deshacer: un arrastre con el
 * mouse, un deslizador, o lo escrito en un campo mientras tiene el foco.
 */
export function useEditGestures() {
  useEffect(() => {
    const { beginGesture, endGesture } = useEditorStore.getState();
    const restart = () => {
      endGesture();
      beginGesture();
    };
    // Al soltar el mouse sobre un campo enfocado, lo que se escriba después es otro gesto.
    const onPointerEnd = () => (isField(document.activeElement) ? restart() : endGesture());
    const onFocusIn = (e: FocusEvent) => {
      if (isField(e.target)) restart();
    };
    const onFocusOut = (e: FocusEvent) => {
      if (isField(e.target)) endGesture();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      // Mantener pulsada una flecha sobre un deslizador es un solo paso.
      if (e.target instanceof HTMLInputElement && e.target.type === 'range') {
        if (!e.repeat) restart();
      } else if (!isField(document.activeElement) && !pointerDown) {
        // Un campo que desaparece con el foco puesto no avisa: no dejar su gesto abierto.
        endGesture();
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement && e.target.type === 'range') endGesture();
    };
    let pointerDown = false;
    const onDown = () => {
      pointerDown = true;
      restart();
    };
    const onUp = () => {
      pointerDown = false;
      onPointerEnd();
    };

    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('pointerup', onUp, true);
    window.addEventListener('pointercancel', onUp, true);
    window.addEventListener('focusin', onFocusIn, true);
    window.addEventListener('focusout', onFocusOut, true);
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keyup', onKeyUp, true);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('pointerup', onUp, true);
      window.removeEventListener('pointercancel', onUp, true);
      window.removeEventListener('focusin', onFocusIn, true);
      window.removeEventListener('focusout', onFocusOut, true);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('keyup', onKeyUp, true);
    };
  }, []);
}
