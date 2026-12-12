-- Interview research (plan §3, M1/M2). Idempotent: safe to re-run.
--
--  * posting.interview_process — the hiring process the JD itself states (jsonb
--    InterviewProcess, basis "stated"), parsed from the raw JD at ingest / renormalize.
--    Prep information only: never read by scoring or filters (invariant #4).
--  * interview_report — one observed loop (structure only: round types, durations, a source
--    URL — never copied review prose). interview_question — one past question, paraphrased
--    (≤ 300 chars), with seen_count and sources.
--
-- tenant_id is NULLABLE on both: null = shared public-source data (JD-stated, a company's own
-- hiring page — like `company`), set = the tenant's own (their loops, their agent's research,
-- pasted material, Tier-3 captures) and private to them. Dedup keys are unique per owner
-- (coalesce(tenant_id::text, '') so the shared rows share one namespace).

alter table posting add column if not exists interview_process jsonb;

create table if not exists interview_report (
  id                uuid primary key default uuid_generate_v4(),
  tenant_id         uuid references tenant(id) on delete cascade,
  company_id        uuid references company(id) on delete set null,
  company_name      text,
  company_name_norm text,
  archetype         text,
  level             text,
  country           text,
  segment           text,
  basis             text not null,               -- stated | user | reported | agent | first_party | guess
  happened_at       text,                        -- ISO date or YYYY-MM
  outcome           text not null default 'unknown',
  process           jsonb not null default '{"rounds": [], "timelineWeeks": null}',
  sources           jsonb not null default '[]',
  source_key        text not null,               -- source URL (or a text hash): a re-import updates in place
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);
create unique index if not exists interview_report_owner_key_idx on interview_report ((coalesce(tenant_id::text, '')), source_key);
create index if not exists interview_report_company_idx on interview_report (company_id);
create index if not exists interview_report_company_norm_idx on interview_report (company_name_norm);
create index if not exists interview_report_tenant_idx on interview_report (tenant_id);

create table if not exists interview_question (
  id                uuid primary key default uuid_generate_v4(),
  tenant_id         uuid references tenant(id) on delete cascade,
  company_id        uuid references company(id) on delete set null,
  company_name      text,
  company_name_norm text,
  archetype         text,
  level             text,                        -- the scope's level band (senior, …)
  country           text,
  segment           text,
  round_type        text not null default 'other',
  text              text not null,               -- paraphrased, ≤ 300 chars
  topics            text[] not null default '{}',
  format            text not null default 'other',
  question_level    text,                        -- warmup | core | senior | curveball
  difficulty        numeric,
  seen_count        int not null default 1,
  last_seen         text,
  basis             text not null,
  sources           jsonb not null default '[]',
  approach          text,
  question_key      text not null,               -- core questionKey(scope, text): company + content words
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);
create unique index if not exists interview_question_owner_key_idx on interview_question ((coalesce(tenant_id::text, '')), question_key);
create index if not exists interview_question_company_idx on interview_question (company_id);
create index if not exists interview_question_company_norm_idx on interview_question (company_name_norm);
create index if not exists interview_question_tenant_idx on interview_question (tenant_id);

-- RLS: shared rows (tenant_id null) readable by every tenant, own rows readable + writable;
-- a tenant can never write a shared row (only the service role, which bypasses RLS, does) —
-- the same split as trend_snapshot in 0002.
alter table interview_report enable row level security;
do $$ begin
  create policy interview_report_read on interview_report for select
    using (tenant_id is null or tenant_id = public.current_tenant());
exception when duplicate_object then null; end $$;
do $$ begin
  create policy interview_report_write on interview_report for all
    using (tenant_id = public.current_tenant()) with check (tenant_id = public.current_tenant());
exception when duplicate_object then null; end $$;

alter table interview_question enable row level security;
do $$ begin
  create policy interview_question_read on interview_question for select
    using (tenant_id is null or tenant_id = public.current_tenant());
exception when duplicate_object then null; end $$;
do $$ begin
  create policy interview_question_write on interview_question for all
    using (tenant_id = public.current_tenant()) with check (tenant_id = public.current_tenant());
exception when duplicate_object then null; end $$;
