/// <reference types="vite/client" />

// Typing the env keys we actually use, so a typo is a compile error rather than `undefined`
// arriving at runtime.
interface ImportMetaEnv {
  /** Base URL of the API. Unset in development — the Vite proxy handles it (see vite.config.ts). */
  readonly VITE_API_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
