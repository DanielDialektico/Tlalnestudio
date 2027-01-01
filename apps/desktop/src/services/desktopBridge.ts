export interface TlalneDesktopApi {
  isDesktop: boolean;
  workerUrl?: string;
  openMediaFiles: () => Promise<string[]>;
  openProjectFile: () => Promise<{ filePath: string | null; name: string; base64: string } | null>;
  saveTextFile: (payload: {
    defaultName: string;
    content: string;
    filters?: { name: string; extensions: string[] }[];
  }) => Promise<string | null>;
  /** Escribe en `filePath` si se conoce; si no (o con `saveAs`), pregunta la ubicación. null = cancelado. */
  saveProjectFile: (payload: {
    filePath: string | null;
    defaultName: string;
    content: string;
    saveAs?: boolean;
  }) => Promise<string | null>;
  readRecovery: () => Promise<string | null>;
  writeRecovery: (content: string) => Promise<void>;
  clearRecovery: () => Promise<void>;
  setUnsavedChanges: (state: { dirty: boolean; name: string }) => void;
  /** El proceso principal pide guardar antes de cerrar; responde si se guardó. */
  onSaveBeforeClose: (handler: () => Promise<boolean>) => () => void;
  revealPath: (filePath: string) => Promise<boolean>;
  getAppInfo: () => Promise<{ isDesktop: boolean; platform: string; version: string; workerUrl: string }>;
}

declare global {
  interface Window {
    tlalneDesktop?: TlalneDesktopApi;
  }
}

export function getDesktopApi(): TlalneDesktopApi | null {
  if (typeof window !== 'undefined' && window.tlalneDesktop?.isDesktop) {
    return window.tlalneDesktop;
  }
  return null;
}
