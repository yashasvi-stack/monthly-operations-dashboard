create table if not exists public.dashboard_editors (
  user_id uuid primary key references auth.users (id) on delete cascade,
  role text not null check (role in ('admin', 'editor')),
  created_at timestamptz not null default now()
);

alter table public.dashboard_editors
  drop constraint if exists dashboard_editors_role_check;
alter table public.dashboard_editors
  add constraint dashboard_editors_role_check check (role in ('admin', 'editor', 'viewer'));

insert into public.dashboard_editors (user_id, role)
select id, 'viewer'
from auth.users
on conflict (user_id) do nothing;

create or replace function public.assign_default_dashboard_viewer()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.dashboard_editors (user_id, role)
  values (new.id, 'viewer')
  on conflict (user_id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created_dashboard_viewer on auth.users;
create trigger on_auth_user_created_dashboard_viewer
after insert on auth.users
for each row execute function public.assign_default_dashboard_viewer();

revoke all on function public.assign_default_dashboard_viewer() from public, anon, authenticated;

create table if not exists public.monthly_targets (
  month_start date not null check (extract(day from month_start) = 1),
  process_id text not null check (process_id in (
    'traceAiTrimming', 'traceAiAnnotation', 'traceAiTriage',
    'traceAiGripperTriage', 'traceVla', 'traceCapture',
    'atlasHousehold', 'atlasCommercial', 'globalLogic', 'claro',
    'arcticVla', 'narrationDc', 'arcticSop'
  )),
  target_type text not null check (target_type in ('duration', 'session_count')),
  target_value text not null,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users (id) on delete set null,
  primary key (month_start, process_id),
  check (
    (process_id in ('traceAiTriage', 'traceAiGripperTriage')) =
    (target_type = 'session_count')
  ),
  check (
    (target_type = 'duration' and target_value ~ '^[0-9]{2,}:[0-5][0-9]:[0-5][0-9]$')
    or (target_type = 'session_count' and target_value ~ '^[0-9]+$')
  )
);

create table if not exists public.daily_entries (
  entry_date date not null,
  process_id text not null check (process_id in (
    'traceAiTrimming', 'traceAiAnnotation', 'traceAiTriage',
    'traceAiGripperTriage', 'traceVla', 'traceCapture',
    'atlasHousehold', 'atlasCommercial', 'globalLogic', 'claro',
    'arcticVla', 'narrationDc', 'arcticSop'
  )),
  value_type text not null check (value_type in ('duration', 'session_count')),
  actual_value text not null,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users (id) on delete set null,
  primary key (entry_date, process_id),
  check (
    (process_id in ('traceAiTriage', 'traceAiGripperTriage')) =
    (value_type = 'session_count')
  ),
  check (
    (value_type = 'duration' and actual_value ~ '^[0-9]{2,}:[0-5][0-9]:[0-5][0-9]$')
    or (value_type = 'session_count' and actual_value ~ '^[0-9]+$')
  )
);

create or replace function public.set_dashboard_row_audit_fields()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  new.updated_by := auth.uid();
  return new;
end;
$$;

drop trigger if exists monthly_targets_audit_fields on public.monthly_targets;
create trigger monthly_targets_audit_fields
before insert or update on public.monthly_targets
for each row execute function public.set_dashboard_row_audit_fields();

drop trigger if exists daily_entries_audit_fields on public.daily_entries;
create trigger daily_entries_audit_fields
before insert or update on public.daily_entries
for each row execute function public.set_dashboard_row_audit_fields();

create or replace function public.is_dashboard_editor()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.dashboard_editors
    where user_id = (select auth.uid())
      and role in ('admin', 'editor')
  );
$$;

create or replace function public.is_dashboard_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.dashboard_editors
    where user_id = (select auth.uid())
      and role = 'admin'
  );
$$;

create or replace function public.admin_list_dashboard_users()
returns table (
  user_id uuid,
  email text,
  role text,
  created_at timestamptz,
  last_sign_in_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_dashboard_admin() then
    raise exception 'Administrator access required' using errcode = '42501';
  end if;

  return query
  select
    users.id,
    users.email::text,
    coalesce(editors.role, 'viewer'),
    users.created_at,
    users.last_sign_in_at
  from auth.users as users
  left join public.dashboard_editors as editors on editors.user_id = users.id
  order by lower(users.email), users.id;
end;
$$;

create or replace function public.set_dashboard_user_role(target_user_id uuid, target_role text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  current_role text;
  admin_count integer;
begin
  if not public.is_dashboard_admin() then
    raise exception 'Administrator access required' using errcode = '42501';
  end if;

  if target_role is null or target_role not in ('admin', 'editor', 'viewer') then
    raise exception 'Role must be admin, editor, or viewer' using errcode = '22023';
  end if;

  lock table public.dashboard_editors in share row exclusive mode;

  if not public.is_dashboard_admin() then
    raise exception 'Administrator access required' using errcode = '42501';
  end if;

  select editors.role into current_role
  from public.dashboard_editors as editors
  where editors.user_id = target_user_id;

  if not found then
    raise exception 'User was not found in dashboard roles' using errcode = 'P0002';
  end if;

  if current_role = 'admin' and target_role <> 'admin' then
    select count(*) into admin_count
    from public.dashboard_editors as editors
    where editors.role = 'admin';

    if admin_count <= 1 then
      raise exception 'At least one administrator must remain' using errcode = '42501';
    end if;
  end if;

  update public.dashboard_editors as editors
  set role = target_role
  where editors.user_id = target_user_id;
end;
$$;

alter table public.dashboard_editors enable row level security;
alter table public.monthly_targets enable row level security;
alter table public.daily_entries enable row level security;

drop policy if exists "Editors can view their own role" on public.dashboard_editors;
drop policy if exists "Users can view their own role" on public.dashboard_editors;
create policy "Users can view their own role"
on public.dashboard_editors for select to authenticated
using (user_id = (select auth.uid()));

drop policy if exists "Anyone can view monthly targets" on public.monthly_targets;
create policy "Anyone can view monthly targets"
on public.monthly_targets for select to anon, authenticated
using (true);

drop policy if exists "Editors can insert monthly targets" on public.monthly_targets;
create policy "Editors can insert monthly targets"
on public.monthly_targets for insert to authenticated
with check (public.is_dashboard_editor());

drop policy if exists "Editors can update monthly targets" on public.monthly_targets;
create policy "Editors can update monthly targets"
on public.monthly_targets for update to authenticated
using (public.is_dashboard_editor())
with check (public.is_dashboard_editor());

drop policy if exists "Editors can delete monthly targets" on public.monthly_targets;
drop policy if exists "Admins can delete monthly targets" on public.monthly_targets;
drop policy if exists "Editors and admins can delete monthly targets" on public.monthly_targets;
create policy "Editors and admins can delete monthly targets"
on public.monthly_targets for delete to authenticated
using (public.is_dashboard_editor());

drop policy if exists "Anyone can view daily entries" on public.daily_entries;
create policy "Anyone can view daily entries"
on public.daily_entries for select to anon, authenticated
using (true);

drop policy if exists "Editors can insert daily entries" on public.daily_entries;
create policy "Editors can insert daily entries"
on public.daily_entries for insert to authenticated
with check (public.is_dashboard_editor());

drop policy if exists "Editors can update daily entries" on public.daily_entries;
create policy "Editors can update daily entries"
on public.daily_entries for update to authenticated
using (public.is_dashboard_editor())
with check (public.is_dashboard_editor());

drop policy if exists "Editors can delete daily entries" on public.daily_entries;
drop policy if exists "Admins can delete daily entries" on public.daily_entries;
drop policy if exists "Editors and admins can delete daily entries" on public.daily_entries;
create policy "Editors and admins can delete daily entries"
on public.daily_entries for delete to authenticated
using (public.is_dashboard_editor());

grant select on public.monthly_targets, public.daily_entries to anon, authenticated;
grant insert, update, delete on public.monthly_targets, public.daily_entries to authenticated;
revoke all on public.dashboard_editors from public, anon, authenticated;
grant select on public.dashboard_editors to authenticated;
grant usage on schema public to anon, authenticated;
revoke all on function public.is_dashboard_editor() from public, anon;
grant execute on function public.is_dashboard_editor() to authenticated;
revoke all on function public.is_dashboard_admin() from public, anon;
grant execute on function public.is_dashboard_admin() to authenticated;
revoke all on function public.admin_list_dashboard_users() from public, anon;
grant execute on function public.admin_list_dashboard_users() to authenticated;
revoke all on function public.set_dashboard_user_role(uuid, text) from public, anon;
grant execute on function public.set_dashboard_user_role(uuid, text) to authenticated;

create or replace view public.monthly_process_reports
with (security_invoker = true)
as
with process_months as (
  select month_start, process_id
  from public.monthly_targets
  union
  select date_trunc('month', entry_date)::date, process_id
  from public.daily_entries
),
actual_totals as (
  select
    date_trunc('month', entry_date)::date as month_start,
    process_id,
    value_type,
    sum(
      case
        when value_type = 'session_count' then actual_value::numeric
        else
          split_part(actual_value, ':', 1)::numeric * 3600
          + split_part(actual_value, ':', 2)::numeric * 60
          + split_part(actual_value, ':', 3)::numeric
      end
    ) as actual_value
  from public.daily_entries
  group by 1, 2, 3
)
select
  keys.month_start,
  keys.process_id,
  targets.target_type,
  targets.target_value,
  coalesce(actuals.actual_value, 0)::text as actual_value,
  coalesce(actuals.value_type, targets.target_type) as value_type
from process_months as keys
left join public.monthly_targets as targets
  on targets.month_start = keys.month_start and targets.process_id = keys.process_id
left join actual_totals as actuals
  on actuals.month_start = keys.month_start and actuals.process_id = keys.process_id;

create or replace view public.daily_production_reports
with (security_invoker = true)
as
select
  entry_date,
  sum(
    case when value_type = 'duration' then
      split_part(actual_value, ':', 1)::numeric * 3600
      + split_part(actual_value, ':', 2)::numeric * 60
      + split_part(actual_value, ':', 3)::numeric
    else 0 end
  ) as duration_seconds,
  sum(case when value_type = 'session_count' then actual_value::numeric else 0 end) as session_id_count
from public.daily_entries
group by entry_date;

grant select on public.monthly_process_reports, public.daily_production_reports to anon, authenticated;

do $$
begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'dashboard_editors'
  ) then
    execute 'alter publication supabase_realtime add table public.dashboard_editors';
  end if;

  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'monthly_targets'
  ) then
    execute 'alter publication supabase_realtime add table public.monthly_targets';
  end if;

  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'daily_entries'
  ) then
    execute 'alter publication supabase_realtime add table public.daily_entries';
  end if;
end;
$$;
