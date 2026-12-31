import { useEffect } from 'react';
import { useEditorStore } from '../store/editorStore';
import { matchesCombo, useShortcutsStore } from '../store/shortcutsStore';

export function useShortcuts() {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (useShortcutsStore.getState().isCapturing) return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)) {
        return;
      }

      const store = useEditorStore.getState();
      const { bindings } = useShortcutsStore.getState();

      if (matchesCombo(e, bindings.playPause)) {
        e.preventDefault();
        store.setIsPlaying(!store.isPlaying);
        return;
      }
      if (matchesCombo(e, bindings.undo)) {
        e.preventDefault();
        store.undo();
        return;
      }
      if (matchesCombo(e, bindings.redo) || matchesCombo(e, 'ctrl+y')) {
        e.preventDefault();
        store.redo();
        return;
      }
      if (matchesCombo(e, bindings.splitPlayhead)) {
        e.preventDefault();
        store.splitClipAtTime(store.playheadSec, store.selectedClipId ?? undefined);
        return;
      }
      if (matchesCombo(e, bindings.unlink)) {
        e.preventDefault();
        if (store.selectedClipId) store.unlinkClip(store.selectedClipId);
        return;
      }
      if (matchesCombo(e, bindings.freezeFrame)) {
        e.preventDefault();
        if (store.selectedClipId) store.createFreezeFrameAtPlayhead(store.selectedClipId);
        return;
      }
      if (matchesCombo(e, bindings.rippleDelete)) {
        if (store.selectedClipId) {
          e.preventDefault();
          store.rippleDeleteClip(store.selectedClipId);
        }
        return;
      }
      if (matchesCombo(e, bindings.deleteClip) || e.key === 'Backspace') {
        if (store.selectedClipId) {
          e.preventDefault();
          store.deleteClip(store.selectedClipId);
        } else if (store.selectedOverlayId) {
          e.preventDefault();
          store.deleteOverlay(store.selectedOverlayId);
        }
        return;
      }
      if (matchesCombo(e, bindings.toolSelect)) {
        store.setTool('select');
      } else if (matchesCombo(e, bindings.toolBlade)) {
        store.setTool('blade');
      } else if (!e.ctrlKey && !e.altKey && e.key.toLowerCase() === 'a') {
        store.setTool('track-select');
      } else if (!e.ctrlKey && !e.altKey && e.key.toLowerCase() === 'r') {
        store.setTool('rate-stretch');
      } else if (!e.ctrlKey && !e.altKey && e.key.toLowerCase() === 'h') {
        store.setTool('hand');
      } else if (!e.ctrlKey && !e.altKey && e.key.toLowerCase() === 't') {
        store.setTool('text');
        store.addOverlayFromTemplate('title-card');
      } else if (matchesCombo(e, bindings.toggleSnap)) {
        store.toggleSnap();
      } else if (matchesCombo(e, bindings.shuttleRev)) {
        store.setPlaybackRate(-1);
        store.setIsPlaying(true);
      } else if (matchesCombo(e, bindings.shuttleStop)) {
        store.setIsPlaying(false);
        store.setPlaybackRate(1);
      } else if (matchesCombo(e, bindings.shuttleFwd)) {
        store.setPlaybackRate(store.isPlaying && store.playbackRate >= 1 ? Math.min(4, store.playbackRate * 2) : 1);
        store.setIsPlaying(true);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        const step = 1 / (store.project.settings.fps || 30);
        store.setPlayheadSec(Math.max(0, store.playheadSec - step));
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        const step = 1 / (store.project.settings.fps || 30);
        store.setPlayheadSec(store.playheadSec + step);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
}
