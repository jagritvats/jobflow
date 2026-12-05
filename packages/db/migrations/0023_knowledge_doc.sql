-- Knowledge base (§4, invariant #3): the candidate's own long-form notes (full experience
-- story, projects, research, answer bank) and their wording rules (kind = 'rules').
-- Generation draws on the job-relevant chunks (core `selectKnowledge`); rules docs are
-- always sent whole. Tenant-scoped like evidence. `source_key` makes a re-import update
-- the same row instead of adding a copy. Idempotent: safe to re-run.

create table if not exists knowledge_doc (
  id          uuid primary key default uuid_generate_v4(),
  tenant_id   uuid not null references tenant(id) on delete cascade,
  title       text not null,
  body        text not null default '',
  tags        text[] not null default '{}',
  kind        text not null default 'notes',   -- notes | rules
  enabled     boolean not null default true,
  source_key  text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists knowledge_doc_tenant_idx on knowledge_doc (tenant_id);
create unique index if not exists knowledge_doc_source_key_idx on knowledge_doc (tenant_id, source_key) where source_key is not null;

-- RLS (same pattern as 0007). Service role (worker + agent) bypasses.
alter table knowledge_doc enable row level security;
do $$ begin
  create policy knowledge_doc_tenant on knowledge_doc
    using (tenant_id = public.current_tenant()) with check (tenant_id = public.current_tenant());
exception when duplicate_object then null; end $$;
