-- Apex Virtual Group: fábrica de ferramentas (v0.11.0).
--
-- bridge_runs ganha o tipo 'tool': a página HTML construída pelo CTO a partir
--   de uma decisão "Ferramenta: ..." aprovada. Continua a haver no máximo uma
--   execução de cada tipo por decisão.
-- radar_runs: auditoria e limite diário do radar de tendências (o CMO lê o
--   Google Trends e propõe ferramentas). Membros leem; quem escreve é a Edge
--   Function com a chave de serviço.

alter table public.bridge_runs
  drop constraint bridge_runs_kind_check;

alter table public.bridge_runs
  add constraint bridge_runs_kind_check
    check (kind in ('record', 'plan', 'tool'));

create table public.radar_runs (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations (id) on delete cascade,
  requested_by    uuid not null references auth.users (id),
  status          text not null check (status in ('ok', 'failed')),
  trends_count    integer not null default 0 check (trends_count >= 0),
  ideas           jsonb not null default '[]'::jsonb check (jsonb_typeof(ideas) = 'array'),
  provider        text not null default '' check (char_length(provider) <= 20),
  model           text not null default '' check (char_length(model) <= 80),
  error           text check (error is null or char_length(error) <= 300),
  created_at      timestamptz not null default now()
);

create index radar_runs_org_idx
  on public.radar_runs (organization_id, created_at desc);

alter table public.radar_runs enable row level security;

create policy radar_runs_select_member on public.radar_runs
  for select to authenticated
  using (private.is_org_member(organization_id));

revoke all on public.radar_runs from anon;
revoke insert, update, delete on public.radar_runs from authenticated;
