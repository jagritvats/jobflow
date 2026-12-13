-- Prep plans (plan §3 / §5, M4). Idempotent: safe to re-run.
--
--  * prep_plan — one deterministic prep plan per (tenant, posting): the core `PrepPlan` as
--    jsonb, the base résumé it was judged from, the budget ("4h" … or "date" with
--    interview_date) and the input hash that decides when it's rebuilt. Prep information only:
--    never read by scoring or filters (invariant #4).
--  * prep_item — the tenant's progress on one plan item, keyed (plan, kind, ref) so a rebuilt
--    plan keeps the status of every item that survives. `due` is the day a dated schedule put it on.
--
-- Both tables are tenant-scoped and private (RLS, like knowledge_doc in 0023).

create table if not exists prep_plan (
  id              uuid primary key default uuid_generate_v4(),
  tenant_id       uuid not null references tenant(id) on delete cascade,
  posting_id      uuid not null references posting(id) on delete cascade,
  base_resume_id  uuid references resume(id) on delete set null,
  budget          text not null,                -- 15m | 1h | 4h | 1d | 3d | 7d | date
  interview_date  text,                         -- YYYY-MM-DD when budget = 'date'
  plan            jsonb not null,
  input_hash      text not null,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create unique index if not exists prep_plan_tenant_posting_idx on prep_plan (tenant_id, posting_id);

create table if not exists prep_item (
  plan_id     uuid not null references prep_plan(id) on delete cascade,
  tenant_id   uuid not null references tenant(id) on delete cascade,
  kind        text not null,                    -- concept | question | story | red_flag | ask | flashcards
  ref         text not null,                    -- the card id within the plan
  status      text not null default 'todo',     -- todo | doing | done | skipped
  due         text,                             -- YYYY-MM-DD
  updated_at  timestamptz not null default now(),
  primary key (plan_id, kind, ref)
);
create index if not exists prep_item_tenant_idx on prep_item (tenant_id);

-- RLS (same pattern as 0023). Service role (worker + agent) bypasses.
alter table prep_plan enable row level security;
do $$ begin
  create policy prep_plan_tenant on prep_plan
    using (tenant_id = public.current_tenant()) with check (tenant_id = public.current_tenant());
exception when duplicate_object then null; end $$;

alter table prep_item enable row level security;
do $$ begin
  create policy prep_item_tenant on prep_item
    using (tenant_id = public.current_tenant()) with check (tenant_id = public.current_tenant());
exception when duplicate_object then null; end $$;
