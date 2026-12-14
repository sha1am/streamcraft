-- Run once in the Supabase SQL Editor for the Streamcraft project.

create table if not exists public.projects (
    id text primary key,
    data jsonb not null,
    updated_at bigint not null
);

create index if not exists projects_updated_at_idx
    on public.projects (updated_at desc);

alter table public.projects enable row level security;
revoke all on table public.projects from anon, authenticated;
grant all on table public.projects to service_role;

-- Private object bucket. All uploads/downloads use the Rust server and its
-- service role key; the browser never receives a Supabase credential.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
    'streamcraft-assets',
    'streamcraft-assets',
    false,
    31457280,
    array['application/pdf', 'application/epub+zip', 'image/png', 'image/jpeg']
)
on conflict (id) do update set
    public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;
