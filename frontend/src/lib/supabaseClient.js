// lib/supabaseClient.js
//
// One shared Supabase client for the whole frontend.
// Only the public anon/publishable key belongs here.
// NEVER put SUPABASE_SERVICE_ROLE_KEY in a Vite environment variable.

import { createClient } from '@supabase/supabase-js';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

export const isSupabaseConfigured = Boolean(supabaseUrl && supabaseAnonKey);

if (!isSupabaseConfigured) {
  console.warn(
    '[Supabase] VITE_SUPABASE_URL and/or VITE_SUPABASE_ANON_KEY are missing. ' +
      'Presence will stay offline until they are set in frontend/.env.'
  );
}

export const supabase = createClient(
  supabaseUrl || 'https://placeholder.supabase.co',
  supabaseAnonKey || 'placeholder-anon-key',
  {
    auth: {
      // This app uses its own JWT login. Do not persist a Supabase auth session.
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
    realtime: {
      // Run supabase-js's built-in heartbeat inside a Web Worker so background
      // tab timer throttling does not drop the WebSocket connection.
      worker: typeof window !== 'undefined' && Boolean(window.Worker),
      params: {
        eventsPerSecond: 5,
      },
    },
  }
);
