-- Apex Virtual Group: perfil da empresa e conversas com os diretores (v0.10.0).
--
-- company_profiles: um texto por organização que os agentes leem antes de
--   responder (o que a empresa é, fase, equipa, orçamento, ferramentas).
--   Membros leem; só o dono escreve.
-- agent_messages: histórico e auditoria das conversas com os diretores.
--   Membros leem; quem escreve é a Edge Function com a chave de serviço.

create table public.company_profiles (
  organization_id uuid primary key references public.organizations (id) on delete cascade,
  content         text not null default '' check (char_length(content) <= 4000),
  updated_by      uuid references auth.users (id) default auth.uid(),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create trigger company_profiles_set_updated_at
  before update on public.company_profiles
  for each row execute function public.set_updated_at();

alter table public.company_profiles enable row level security;

create policy company_profiles_select_member on public.company_profiles
  for select to authenticated
  using (private.is_org_member(organization_id));

create policy company_profiles_insert_owner on public.company_profiles
  for insert to authenticated
  with check (private.is_org_owner(organization_id));

create policy company_profiles_update_owner on public.company_profiles
  for update to authenticated
  using (private.is_org_owner(organization_id))
  with check (private.is_org_owner(organization_id));

revoke all on public.company_profiles from anon;
revoke delete on public.company_profiles from authenticated;

create table public.agent_messages (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  user_id         uuid not null references auth.users (id),
  role_code       text not null check (role_code in
                    ('CEO','CFO','COO','CTO','CLO','CMO','CCO','CSO','CRO')),
  question        text not null check (char_length(question) between 1 and 1000),
  answer          text not null check (char_length(answer) <= 6000),
  provider        text not null default '' check (char_length(provider) <= 20),
  model           text not null default '' check (char_length(model) <= 80),
  created_at      timestamptz not null default now()
);

create index agent_messages_org_role_idx
  on public.agent_messages (organization_id, role_code, created_at desc);

alter table public.agent_messages enable row level security;

create policy agent_messages_select_member on public.agent_messages
  for select to authenticated
  using (private.is_org_member(organization_id));

revoke all on public.agent_messages from anon;
revoke insert, update, delete on public.agent_messages from authenticated;
