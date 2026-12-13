/**
 * Version of what `buildPrepPlan` derives. It is part of the stored plan's input hash, so
 * BUMP IT whenever the same inputs would give a different plan (ranking, cards, schedule,
 * library) — stored plans then rebuild once on their next read, keeping the ticked boxes of
 * items that survive.
 *
 * History: 1 = first deterministic plan (M4).
 */
export const PREP_PLAN_VERSION = 1;
