-- ============================================================
--  JAL Aircraft Fleet Database - Supabase セットアップ SQL
--  既存プロジェクト (ana-fleet-database) に JAL 用テーブルを追加します。
--  ANA 側のテーブルには一切触れません。何度実行しても安全です（冪等）。
-- ============================================================

create extension if not exists pgcrypto;

-- ------------------------------------------------------------
-- 1. jal_aircraft テーブル（ANA版の全カラム + 運航会社 operator）
-- ------------------------------------------------------------
create table if not exists public.jal_aircraft (
  id                   uuid primary key default gen_random_uuid(),
  registration         text not null unique,
  aircraft_type        text not null,
  variant              text,
  engine               text,
  msn                  text,
  line_number          text,
  first_flight         text,
  jal_registration_date text,
  status               text not null default '運用中',
  notes                text,
  seat_count             integer,
  first_class_seats      integer,
  business_class_seats   integer,
  premium_economy_seats  integer,
  economy_class_seats    integer,
  operation_type         text,
  retirement_date        text,
  wifi                   boolean,
  special_livery         text,
  operator               text,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);

create or replace function public.set_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end $$;

drop trigger if exists jal_aircraft_set_updated_at on public.jal_aircraft;
create trigger jal_aircraft_set_updated_at
  before update on public.jal_aircraft
  for each row execute function public.set_updated_at();

-- ------------------------------------------------------------
-- 2. jal_aircraft_photos テーブル
-- ------------------------------------------------------------
create table if not exists public.jal_aircraft_photos (
  id          uuid primary key default gen_random_uuid(),
  aircraft_id uuid not null references public.jal_aircraft(id) on delete cascade,
  file_path   text not null,
  public_url  text not null,
  created_at  timestamptz not null default now()
);
create index if not exists jal_aircraft_photos_aircraft_id_idx
  on public.jal_aircraft_photos (aircraft_id);

-- ------------------------------------------------------------
-- 3. RLS（一般: SELECT のみ / ログイン済み: 書き込み可）
-- ------------------------------------------------------------
alter table public.jal_aircraft enable row level security;
alter table public.jal_aircraft_photos enable row level security;

grant usage on schema public to anon, authenticated;
grant select on public.jal_aircraft, public.jal_aircraft_photos to anon;
grant select, insert, update, delete on public.jal_aircraft, public.jal_aircraft_photos to authenticated;
grant select, insert, update, delete on public.jal_aircraft, public.jal_aircraft_photos to service_role;

drop policy if exists "jal_aircraft_public_read"   on public.jal_aircraft;
drop policy if exists "jal_aircraft_admin_insert"  on public.jal_aircraft;
drop policy if exists "jal_aircraft_admin_update"  on public.jal_aircraft;
drop policy if exists "jal_aircraft_admin_delete"  on public.jal_aircraft;

create policy "jal_aircraft_public_read" on public.jal_aircraft
  for select to anon, authenticated using (true);
create policy "jal_aircraft_admin_insert" on public.jal_aircraft
  for insert to authenticated with check (true);
create policy "jal_aircraft_admin_update" on public.jal_aircraft
  for update to authenticated using (true) with check (true);
create policy "jal_aircraft_admin_delete" on public.jal_aircraft
  for delete to authenticated using (true);

drop policy if exists "jal_photos_public_read"   on public.jal_aircraft_photos;
drop policy if exists "jal_photos_admin_insert"  on public.jal_aircraft_photos;
drop policy if exists "jal_photos_admin_update"  on public.jal_aircraft_photos;
drop policy if exists "jal_photos_admin_delete"  on public.jal_aircraft_photos;

create policy "jal_photos_public_read" on public.jal_aircraft_photos
  for select to anon, authenticated using (true);
create policy "jal_photos_admin_insert" on public.jal_aircraft_photos
  for insert to authenticated with check (true);
create policy "jal_photos_admin_update" on public.jal_aircraft_photos
  for update to authenticated using (true) with check (true);
create policy "jal_photos_admin_delete" on public.jal_aircraft_photos
  for delete to authenticated using (true);

-- ------------------------------------------------------------
-- 4. Storage バケット jal-aircraft-photos（公開読み取り）
-- ------------------------------------------------------------
insert into storage.buckets (id, name, public)
values ('jal-aircraft-photos', 'jal-aircraft-photos', true)
on conflict (id) do update set public = true;

drop policy if exists "jal_bucket_public_read"   on storage.objects;
drop policy if exists "jal_bucket_admin_insert"  on storage.objects;
drop policy if exists "jal_bucket_admin_update"  on storage.objects;
drop policy if exists "jal_bucket_admin_delete"  on storage.objects;

create policy "jal_bucket_public_read" on storage.objects
  for select to anon, authenticated
  using (bucket_id = 'jal-aircraft-photos');
create policy "jal_bucket_admin_insert" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'jal-aircraft-photos');
create policy "jal_bucket_admin_update" on storage.objects
  for update to authenticated
  using (bucket_id = 'jal-aircraft-photos') with check (bucket_id = 'jal-aircraft-photos');
create policy "jal_bucket_admin_delete" on storage.objects
  for delete to authenticated
  using (bucket_id = 'jal-aircraft-photos');
