export interface TlalneDesktopApi {
  isDesktop: boolean;
  openMediaFiles: () => Promise<string[]>;
  openProjectFile: () => Promise<{ filePath: string; name: string; base64: string } | null>;
  saveTextFile: (payload: {
    defaultName: string;
    content: string;
    filters?: { name: string; extensions: string[] }[];
  }) => Promise<string | null>;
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
