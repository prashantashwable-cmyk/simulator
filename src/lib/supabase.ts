import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { SavedProject } from './projects';

/**
 * Optional cloud sync. Only active when VITE_SUPABASE_URL and
 * VITE_SUPABASE_ANON_KEY are provided at build time. Demo mode (default)
 * never requires registration and keeps everything on-device.
 */
const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

export const supabase: SupabaseClient | null = url && key ? createClient(url, key) : null;
export const cloudConfigured = !!supabase;

export async function signInWithEmail(email: string) {
  if (!supabase) throw new Error('Cloud sync is not configured for this build.');
  const { error } = await supabase.auth.signInWithOtp({ email, options: { emailRedirectTo: window.location.href } });
  if (error) throw error;
}

export async function currentUser() {
  if (!supabase) return null;
  const { data } = await supabase.auth.getUser();
  return data.user;
}

export async function signOut() {
  await supabase?.auth.signOut();
}

export async function pushProject(p: SavedProject) {
  if (!supabase) throw new Error('Cloud sync is not configured for this build.');
  const user = await currentUser();
  if (!user) throw new Error('Sign in to sync projects.');
  const { error } = await supabase.from('projects').upsert({
    id: p.id,
    owner: user.id,
    name: p.name,
    thumbnail: p.thumbnail,
    state: p.state,
    updated_at: new Date(p.updatedAt).toISOString(),
  });
  if (error) throw error;
}

export async function pullProjects(): Promise<SavedProject[]> {
  if (!supabase) return [];
  const user = await currentUser();
  if (!user) return [];
  const { data, error } = await supabase.from('projects').select('id,name,thumbnail,state,created_at,updated_at').order('updated_at', { ascending: false });
  if (error) throw error;
  return (data ?? []).map((r) => ({
    id: r.id as string,
    name: r.name as string,
    thumbnail: (r.thumbnail as string) ?? '',
    state: r.state as SavedProject['state'],
    createdAt: Date.parse(r.created_at as string),
    updatedAt: Date.parse(r.updated_at as string),
    synced: true,
  }));
}
