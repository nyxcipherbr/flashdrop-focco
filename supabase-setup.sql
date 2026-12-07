-- =====================================================================
-- FOCCO / NyxCipher Technology — Setup Blindado do Banco e Storage (Supabase)
-- Cole este script no "SQL Editor" do Supabase e clique em "Run".
-- =====================================================================

-- 1. Configurações do evento
create table if not exists public.event_settings (
  id text primary key,
  data jsonb not null,
  updated_at timestamptz not null default now()
);

-- 2. Fotos do evento
create table if not exists public.photos (
  id text primary key,
  filename text not null,
  original_name text,
  mime_type text default 'image/jpeg',
  size integer default 0,
  source text default 'capture',
  hash text,
  remote_url text,
  downloads integer default 0,
  created_at timestamptz not null default now()
);

-- 3. Contatos coletados (Nome + WhatsApp)
create table if not exists public.leads (
  id text primary key,
  name text not null,
  whatsapp text not null,
  whatsapp_digits text not null,
  photo_id text,
  token text not null,
  created_at timestamptz not null default now()
);

-- 4. Cibersegurança (LGPD): ativa Row Level Security (RLS) em todas as tabelas.
-- Bloqueia 100% do acesso público via chave anon; apenas o backend (service_role) acessa.
alter table public.event_settings enable row level security;
alter table public.photos enable row level security;
alter table public.leads enable row level security;

-- 5. Bucket para salvar as fotos permanentemente
insert into storage.buckets (id, name, public)
values ('event-photos', 'event-photos', true)
on conflict (id) do update set public = true;
