"use client";

import { memo, useId, useState } from "react";
import type { FeedCard } from "@/lib/feed";
import {
  RESUME_ACTION_PILL,
  ageText,
  closeCallText,
  experienceText,
  locationText,
  payText,
  resumeActionTone,
  resumeScoreLine,
  roleText,
  sourceLabel,
  type ResumeLabelSource,
} from "@/lib/cardText";
import { buildSalaryLookupLinks } from "@/lib/salaryLookup";
import { interviewChip } from "@/lib/interviewText";
import { Badge, Icon, ScoreRing } from "@/components/ui";
import { skillText } from "@jobflow/core";

const TIER3 = new Set(["naukri", "ambitionbox", "glassdoor", "linkedin"]);
const NO_RESUMES: readonly ResumeLabelSource[] = [];

/**
 * "Best with Backend SDE-2 · 82 (AI / LLM 79, Startup 71)" — every per-résumé score inline,
 * the advice as a pill (as-is / tailor / gap / close call). The summary adds the "why" on hover.
 */
function ResumeLine({ best, resumes }: { best: NonNullable<FeedCard["bestResume"]>; resumes: readonly ResumeLabelSource[] }) {
  const line = resumeScoreLine(best, resumes);
  const close = closeCallText(best, resumes);
  const action = best.advice?.action as string | undefined;
  return (
    <p className="match__resume" title={best.advice?.summary || undefined}>
      {action && (
        <Badge tone={resumeActionTone(action)} className="match__resume-pill">
          {RESUME_ACTION_PILL[action] ?? action}
        </Badge>
      )}
      {close ? (
        <span className="match__resume-text">
          {close}
          <span className="match__resume-scores">
            {" "}
            ({line.bestLabel} <span className="num">{line.bestScore}</span>
            {line.others.map((o) => (
              <span key={o.slug}>
                , {o.label} <span className="num">{o.score}</span>
              </span>
            ))}
            )
          </span>
        </span>
      ) : (
        <span className="match__resume-text">
          Best with <b>{line.bestLabel}</b> · <span className="num">{line.bestScore}</span>
          {line.others.length > 0 && (
            <span className="match__resume-scores">
              {" "}
              (
              {line.others.map((o, i) => (
                <span key={o.slug}>
                  {i > 0 ? ", " : ""}
                  {o.label} <span className="num">{o.score}</span>
                </span>
              ))}
              )
            </span>
          )}
        </span>
      )}
    </p>
  );
}

/*
 * One job in a list (Jobs, Search) — the card is the product. Scan path, top to bottom:
 * score → title (opens the Job page, the hub for deciding and acting) → company · location →
 * honesty badges (freshness, source, trust, YoE asked, pay — an estimate is always marked as
 * one) → best résumé + every résumé's score → stack/level notes → red flags → skills → quick actions (Save, Hide, Tailor, Apply →
 * the Job page's apply checklist). Unscored cards (before onboarding) show no score and no
 * fit judgement. Nothing the scorer knows about a caveat hides behind a hover; tooltips only
 * add the "why".
 */
export const MatchCard = memo(function MatchCard({
  card,
  index: _index,
  scored = true,
  selected = false,
  userYoe = null,
  onSave,
  onHide,
  onMarkApplied,
  onInvalidate,
  moreAtCompany = 0,
  resumes = NO_RESUMES,
}: {
  card: FeedCard & { inFeed?: boolean };
  /** the tenant's base résumés: labels for the per-résumé scores, choices for "applied with" */
  resumes?: readonly ResumeLabelSource[];
  /** this company's cards further down the list (the spread or the page put them there) */
  moreAtCompany?: number;
  index: number;
  /** false before onboarding: no score, no fit judgement */
  scored?: boolean;
  /** keyboard focus on the Jobs page */
  selected?: boolean;
  /** candidate's years of experience for estimated-pay lookup queries */
  userYoe?: number | null;
  onSave?: (card: FeedCard) => void;
  onHide?: (card: FeedCard) => void;
  /** `baseResumeId`: the résumé the person says they applied with (undefined = the recommended one) */
  onMarkApplied?: (card: FeedCard, baseResumeId?: string) => void;
  /** only in the "Reported" collection: restore a listing marked invalid */
  onInvalidate?: (card: FeedCard) => void;
}) {
  // "mark applied" asks which résumé went out when there's more than one to choose from
  const [picking, setPicking] = useState(false);
  const [appliedWith, setAppliedWith] = useState<string>("");
  const pickId = useId();
  const startMarkApplied = () => {
    if (!onMarkApplied) return;
    if (resumes.length < 2) return onMarkApplied(card);
    setAppliedWith(card.bestResume?.id ?? resumes[0]?.id ?? "");
    setPicking(true);
  };
  const confirmMarkApplied = () => {
    setPicking(false);
    onMarkApplied?.(card, appliedWith || undefined);
  };
  const geoBad = card.location.remoteGeo === "us_only" || card.location.remoteGeo === "eu_only";
  const locUncertain = card.location.confidence < 0.5;
  const locText = locationText(card);
  const exp = experienceText(card.experience);
  const pay = payText(card);
  const salaryLinks = card.comp && pay?.estimate ? buildSalaryLookupLinks(card, userYoe) : null;
  const jobHref = `/jobs/${card.id}`;
  const tailorHref = card.bestResume?.slug ? `/tailor/${card.id}?base=${encodeURIComponent(card.bestResume.slug)}` : `/tailor/${card.id}`;
  const titleId = `match-${card.id}-title`;
  const presets = card.presets ?? [];
  // "~4 rounds · OA → DSA → LLD → HM · guess" — always says its basis; null hides it
  const interview = interviewChip(card.interview);

  return (
    <article
      className="match"
      aria-labelledby={titleId}
      data-selected={selected || undefined}
      data-card-id={card.id}
      data-invalid={card.invalidated || undefined}
    >
      <ScoreRing score={scored ? card.score : null} />

      <div className="match__body">
        <div className="match__head">
          <h2 className="match__title" id={titleId}>
            <a className="match__title-link" href={jobHref}>
              {card.title}
            </a>
          </h2>
          <div className="match__kind">
            <span className="match__arch">{roleText(card.archetype)}</span>
            {presets.length > 0 && (
              <span className="preset-tags" title="The discovery presets this job belongs to">
                {presets.map((p) => (
                  <span key={p} className="match__preset">
                    #{p}
                  </span>
                ))}
              </span>
            )}
          </div>
        </div>

        <div className="match__sub">
          <a className="match__company" href={`/company/${card.companyId}`}>
            {card.company}
          </a>
          <span className="dot" aria-hidden="true">
            ·
          </span>
          <span className={geoBad ? "loc--warn" : undefined}>
            {geoBad && <Icon name="warn" size={13} />} {locText}
          </span>
          {locUncertain && (
            <span className="loc-uncertain" title="We couldn't read the location confidently — check it before applying">
              · check location
            </span>
          )}
          {card.applied && (
            <Badge tone="good" title="This role is in your Applications">
              <Icon name="check" size={12} />
              in Applications
            </Badge>
          )}
        </div>

        <div className="match__tags">
          <Badge tone={card.ageDays <= 3 ? "good" : "neutral"} title="When the source first posted it">
            <span className="badge__dot" aria-hidden="true" />
            {ageText(card.ageDays)}
          </Badge>
          {card.atsDirect ? (
            <Badge tone="info" title="Straight from the employer's job board — complete and current">
              employer board
            </Badge>
          ) : (
            <Badge title={`Found via ${sourceLabel(card.source)} — check the original listing`}>via {sourceLabel(card.source)}</Badge>
          )}
          {card.companyType && (
            <Badge
              tone={card.companyType === "startup" ? "accent" : "neutral"}
              title={card.companyTypeReason ?? (card.companyType === "startup" ? "Startup employer" : "Corporate / enterprise employer")}
            >
              {card.companyType}
            </Badge>
          )}
          {TIER3.has(card.source) && <Badge tone="warn">found by your local agent</Badge>}
          {card.agency && (
            <Badge tone="warn" title="A recruiter posted this for a client, not the employer itself — the client may be unnamed and replies are usually slower">
              staffing agency
            </Badge>
          )}
          {card.services && <Badge title="IT-services / outsourcing employer">IT services</Badge>}
          {card.trust < 0.4 && (
            <Badge tone="warn" title="This listing has signs of being stale, re-posted, or from an agency">
              low trust {Math.round(card.trust * 100)}%
            </Badge>
          )}
          {exp && (
            <Badge
              tone={scored && card.experience.fit === "far" ? "bad" : scored && card.experience.fit === "stretch" ? "warn" : "neutral"}
              data-fit={card.experience.fit ?? undefined}
              title="Years of experience the posting asks for"
            >
              asks {exp}
            </Badge>
          )}
          {card.comp && pay && (
            salaryLinks ? (
              <a
                className="badge badge--neutral badge--estimate tag comp comp--lookup"
                data-estimate="true"
                href={salaryLinks.googleUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(e) => e.stopPropagation()}
                title={`Verify estimate on Google: "${salaryLinks.query}" · ${pay.title}`}
              >
                {card.comp.label}{" "}
                <span className="conf">
                  · {Math.round((card.comp.confidenceScore ?? 0) * 100)}%
                </span>
                <span className="comp__ext" aria-hidden="true">↗</span>
                <span className="sr-only"> (verify estimate on Google in a new tab)</span>
              </a>
            ) : (
              <Badge estimate={pay.estimate} className="tag comp" data-estimate={pay.estimate || undefined} title={pay.title}>
                {card.comp.label}{" "}
                <span className="conf">
                  · {card.comp.confidence}
                </span>
              </Badge>
            )
          )}
          {interview && (
            <Badge estimate={interview.estimate} className="match__interview" title={interview.title}>
              {interview.text}
            </Badge>
          )}
        </div>

        {scored && card.bestResume && <ResumeLine best={card.bestResume} resumes={resumes} />}

        {(card.stackNote || card.levelNote) && (
          <dl className="match__notes">
            {card.stackNote && (
              <>
                <dt>stack</dt>
                <dd className={/primary language/i.test(card.stackNote) ? "stack-lang" : undefined}>{card.stackNote}</dd>
              </>
            )}
            {card.levelNote && (
              <>
                <dt>level</dt>
                <dd>{card.levelNote}</dd>
              </>
            )}
          </dl>
        )}

        {(card.redFlags.length > 0 || (card.invalidated && card.invalidReason)) && (
          <ul className="match__flags" aria-label="Flags">
            {card.redFlags.map((f, i) => (
              <li className="match__flag" key={i}>
                <Icon name="warn" size={14} />
                <span>{f}</span>
              </li>
            ))}
            {card.invalidated && card.invalidReason && (
              <li className="match__flag match__flag--bad">
                <Icon name="ban" size={14} />
                <span>reported · {card.invalidReason}</span>
              </li>
            )}
          </ul>
        )}

        {card.siblings?.length > 0 && (
          <p className="match__more">
            Also posted for{" "}
            {card.siblings.map((sib, i) => (
              <span key={sib.id}>
                {i > 0 ? ", " : ""}
                <a href={`/jobs/${sib.id}`}>{sib.place}</a>
              </span>
            ))}
          </p>
        )}

        {moreAtCompany > 0 && (
          <p className="match__more">
            <a href={`/company/${card.companyId}`}>
              +{moreAtCompany} more at {card.company} further down
            </a>
          </p>
        )}

        {card.skills.length > 0 && (
          <div className="match__skills" aria-label="Skills in the posting">
            {card.skills.map((s) => (
              <span className="match__skill" key={s}>
                {skillText(s)}
              </span>
            ))}
          </div>
        )}
      </div>

      <div className="match__foot">
        <div className="match__manage">
          {onSave && (
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              aria-pressed={card.bookmarked}
              onClick={() => onSave(card)}
              title={card.bookmarked ? "Remove from Saved" : "Save for later — it's added to Applications as Saved"}
            >
              <Icon name="bookmark" size={14} />
              <span className="btn__text">{card.bookmarked ? "saved" : "save"}</span>
            </button>
          )}
          {onHide && (
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              onClick={() => onHide(card)}
              title={card.archived ? "Show it in your Jobs again" : "Not for me — hide it (find it under Hidden)"}
            >
              <Icon name={card.archived ? "unarchive" : "archive"} size={14} />
              <span className="btn__text">{card.archived ? "unhide" : "hide"}</span>
            </button>
          )}
          {onMarkApplied && !card.applied && !picking && (
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              onClick={startMarkApplied}
              title="Record that you submitted an application for this role"
            >
              <Icon name="check" size={14} />
              <span className="btn__text">mark applied</span>
            </button>
          )}
          {onMarkApplied && !card.applied && picking && (
            <div className="applied-with" role="group" aria-label={`Mark “${card.title}” applied`}>
              <label className="applied-with__label" htmlFor={pickId}>
                applied with
              </label>
              <select
                id={pickId}
                className="select applied-with__select"
                value={appliedWith}
                onChange={(e) => setAppliedWith(e.target.value)}
                autoFocus
                onKeyDown={(e) => {
                  if (e.key === "Escape") setPicking(false);
                }}
              >
                {resumes.map((r) => (
                  <option key={r.id} value={r.id}>
                    {`${r.name}${r.id === card.bestResume?.id ? " (recommended)" : ""}`}
                  </option>
                ))}
              </select>
              <button type="button" className="btn btn--secondary btn--sm" onClick={confirmMarkApplied}>
                <Icon name="check" size={14} />
                <span className="btn__text">mark applied</span>
              </button>
              <button type="button" className="btn btn--ghost btn--sm" onClick={() => setPicking(false)} aria-label="Cancel">
                <Icon name="x" size={14} />
              </button>
            </div>
          )}
          {onInvalidate && card.invalidated && (
            <button type="button" className="btn btn--ghost btn--sm btn--danger-quiet" onClick={() => onInvalidate(card)} title="Restore this listing">
              <Icon name="restore" size={14} />
              <span className="btn__text">restore</span>
            </button>
          )}
        </div>
        <div className="match__go">
          <a className="btn btn--secondary btn--sm" href={tailorHref} title="Draft a résumé, cover letter or answers for this job — from your own material">
            <Icon name="pencil" size={14} />
            tailor
          </a>
          {card.applyUrl ? (
            <a
              className="btn btn--primary btn--sm"
              href={card.applyUrl}
              target="_blank"
              rel="noopener noreferrer"
              title="Open the company's career / application page in a new tab"
            >
              Apply ↗
              <span className="sr-only"> (opens career page in a new tab)</span>
            </a>
          ) : (
            <a className="btn btn--primary btn--sm" href={`${jobHref}#apply`} title="See what's ready, open or pre-fill the form — you always submit">
              Apply →
            </a>
          )}
        </div>
      </div>
    </article>
  );
});
