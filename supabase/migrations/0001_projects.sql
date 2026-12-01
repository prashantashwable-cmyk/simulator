-- AIEC Motion Physics Simulator Pro — optional cloud sync schema.
-- Demo mode never touches this; it is used only when VITE_SUPABASE_URL and
-- VITE_SUPABASE_ANON_KEY are configured at build time.

create table if not exists public.projects (
  id uuid primary key,
  owner uuid not null references auth.users (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 200),
  thumbnail text,
  state jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists projects_owner_updated_idx on public.projects (owner, updated_at desc);

alter table public.projects enable row level security;

create policy "projects: owner can read" on public.projects
  for select using (auth.uid() = owner);
create policy "projects: owner can insert" on public.projects
  for insert with check (auth.uid() = owner);
create policy "projects: owner can update" on public.projects
  for update using (auth.uid() = owner) with check (auth.uid() = owner);
create policy "projects: owner can delete" on public.projects
  for delete using (auth.uid() = owner);

-- Cinematic Studio: movie projects and their render jobs (render farm state).
create table if not exists public.movies (
  id uuid primary key default gen_random_uuid(),
  owner uuid not null references auth.users (id) on delete cascade,
  title text not null,
  spec jsonb not null,
  status text not null default 'draft',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.movies enable row level security;
create policy "movies: owner all" on public.movies
  for all using (auth.uid() = owner) with check (auth.uid() = owner);
