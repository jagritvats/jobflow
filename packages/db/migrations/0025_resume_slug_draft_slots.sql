-- Multi-résumé follow-ups (§4, §11). Idempotent: safe to re-run.
--
-- 1. Résumé slugs are looked up case-insensitively (`getResumeBySlug`: lower(slug) = lower($2)),
--    so uniqueness must be case-insensitive too — otherwise "Backend" and "backend" could both
--    exist and a lookup would pick one arbitrarily. Slugs are normalized to lowercase on save
--    (core `normalizeResumeSlug`), so existing rows already satisfy this.
create unique index if not exists resume_tenant_slug_lower_idx on resume (tenant_id, lower(slug));

-- 2. Tailored drafts are cached per BASE résumé: the slot is (tenant, posting, kind, prompt,
--    base résumé), so tailoring the same job from "backend" and then "ai" keeps both drafts
--    instead of the second overwriting the first. A draft whose base résumé is deleted goes
--    with it (cascade, not set null): it has no base left to be judged stale against, and a
--    nulled base would collide with the profile-based (null) slot.
alter table generation drop constraint if exists generation_base_resume_id_fkey;
alter table generation
  add constraint generation_base_resume_id_fkey foreign key (base_resume_id) references resume(id) on delete cascade;

-- keep only the newest row per slot before enforcing it (saves already replaced the slot,
-- so this normally deletes nothing)
delete from generation g
  using generation newer
  where g.tenant_id = newer.tenant_id
    and g.posting_id is not distinct from newer.posting_id
    and g.kind = newer.kind
    and g.prompt = newer.prompt
    and g.base_resume_id is not distinct from newer.base_resume_id
    and (g.created_at < newer.created_at or (g.created_at = newer.created_at and g.id < newer.id));

create unique index if not exists generation_slot_base_uidx
  on generation (tenant_id, coalesce(posting_id::text, ''), kind, prompt, coalesce(base_resume_id::text, ''));
