import { useEffect } from 'react';
import { useEditorStore } from '../store/editorStore';

export function useShortcuts() {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)) {
        return;
      }

      const store = useEditorStore.getState();
      const ctrl = e.ctrlKey || e.metaKey;

      if (e.code === 'Space') {
        e.preventDefault();
        store.setIsPlaying(!store.isPlaying);
        return;
      }

      if (ctrl && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        store.undo();
        return;
      }
      if (ctrl && ((e.key.toLowerCase() === 'z' && e.shiftKey) || e.key.toLowerCase() === 'y')) {
        e.preventDefault();
        store.redo();
        return;
      }
      if (ctrl && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        store.splitClipAtTime(store.playheadSec, store.selectedClipId ?? undefined);
        return;
      }
      if (ctrl && e.key.toLowerCase() === 'l') {
        e.preventDefault();
        if (store.selectedClipId) store.unlinkClip(store.selectedClipId);
        return;
      }

      if (!ctrl) {
        switch (e.key.toLowerCase()) {
          case 'v':
            store.setTool('select');
            break;
          case 'c':
            store.setTool('blade');
            break;
          case 's':
            store.toggleSnap();
            break;
          case 'j':
            store.setPlaybackRate(-1);
            store.setIsPlaying(true);
            break;
          case 'k':
            store.setIsPlaying(false);
            store.setPlaybackRate(1);
            break;
          case 'l':
            store.setPlaybackRate(store.isPlaying && store.playbackRate >= 1 ? Math.min(4, store.playbackRate * 2) : 1);
            store.setIsPlaying(true);
            break;
          case 'arrowleft': {
            e.preventDefault();
            const step = 1 / (store.project.settings.fps || 30);
            store.setPlayheadSec(Math.max(0, store.playheadSec - step));
            break;
          }
          case 'arrowright': {
            e.preventDefault();
            const step = 1 / (store.project.settings.fps || 30);
            store.setPlayheadSec(store.playheadSec + step);
            break;
          }
          case 'delete':
          case 'backspace':
            if (store.selectedClipId) {
              e.preventDefault();
              if (e.shiftKey) store.rippleDeleteClip(store.selectedClipId);
              else store.deleteClip(store.selectedClipId);
            }
            break;
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
}
