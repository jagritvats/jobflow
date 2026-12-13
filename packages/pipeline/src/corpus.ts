import type { PostingSummary } from "@jobflow/core";
import type { Repository } from "@jobflow/db";

/**
 * The whole active corpus as SUMMARIES (no JD text, no embedding): for passes that need a
 * global view of pay / location / lifecycle fields — the salary estimator's comparables pool,
 * the calibration backtest, dedup's clustering. A few MB where `listActivePostings` was
 * ~280 MB; passes that read the JD stream `iterateActivePostings` batch by batch instead.
 */
export async function activePostingSummaries(repo: Pick<Repository, "iterateActivePostings">): Promise<PostingSummary[]> {
  const out: PostingSummary[] = [];
  for await (const batch of repo.iterateActivePostings({ fields: "summary" })) {
    for (const p of batch) out.push(p);
  }
  return out;
}
