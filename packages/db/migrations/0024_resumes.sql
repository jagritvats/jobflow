-- Multi-résumé profiles (§4, §11): N named base résumés per tenant (backend / ai / startup /
-- platform …). Each résumé owns its skills, target archetypes, text, LaTeX, uploaded file and
-- cached embedding; global constraints (salary floor, location, seniority, contact) stay on
-- `profile`. Each `match` row stays 1-per-(tenant, posting) and stores the winning résumé,
-- per-résumé scores, and apply/tailor/gap advice. Idempotent: safe to re-run.

create table if not exists resume (
  id                uuid primary key default uuid_generate_v4(),
  tenant_id         uuid not null references tenant(id) on delete cascade,
  slug              text not null,
  name              text not null,
  category          text not null default 'custom',
  tags              text[] not null default '{}',
  target_archetypes text[] not null default '{}',
  skills            text[] not null default '{}',
  resume_text       text not null default '',
  resume_latex      text not null default '',
  resume_file       jsonb,
  embedding         jsonb,
  is_default        boolean not null default false,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  unique (tenant_id, slug)
);
create index if not exists resume_tenant_idx on resume (tenant_id);

-- RLS (same pattern as 0007 / 0023). Service role (worker + agent) bypasses.
alter table resume enable row level security;
do $$ begin
  create policy resume_tenant on resume
    using (tenant_id = public.current_tenant()) with check (tenant_id = public.current_tenant());
exception when duplicate_object then null; end $$;

-- Per-match winning résumé, score breakdown across résumés, and honest apply advice
alter table match add column if not exists resume_id uuid references resume(id) on delete set null;
alter table match add column if not exists resume_slug text;
alter table match add column if not exists resume_scores jsonb;
alter table match add column if not exists resume_advice jsonb;

-- Record which base résumé a tailored draft or application used
alter table generation add column if not exists base_resume_id uuid references resume(id) on delete set null;
alter table application add column if not exists base_resume_id uuid references resume(id) on delete set null;
