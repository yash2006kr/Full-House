/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_SUPABASE_URL?: string;
  readonly VITE_SUPABASE_PUBLISHABLE_KEY?: string;
  readonly VITE_SUPABASE_ANON_KEY?: string;
  readonly VITE_EDGE_FUNCTIONS_URL?: string;
  readonly VITE_EVENT_NAME?: string;
  readonly VITE_SCHEDULED_START_ISO?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
