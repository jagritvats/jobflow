/**
 * Version of what the interview parser + segment prior derive (`parseInterviewProcess`,
 * `priorProcess`). Stored processes carry it as `parseVersion`; `renormalizePosting` re-parses a
 * posting whose stored process is older. BUMP IT (and NORMALIZE_VERSION, which schedules the
 * re-derive pass on existing stores) when either returns something different for the same input.
 *
 * Lives in its own module so parse / prior / blend can all read it without importing each other.
 *
 * History: 1 = first parser (M1).
 */
export const INTERVIEW_PARSE_VERSION = 1;
