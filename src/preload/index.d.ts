import type { AtlasBridge } from '../shared/bridge';

declare global {
  interface Window {
    /** Presente en la app de escritorio. En el navegador no existe y se usa el puente web. */
    atlas?: AtlasBridge;
  }
}

export {};
