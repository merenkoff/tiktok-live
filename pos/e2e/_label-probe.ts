// Browser half of `price-labels.spec.ts`: draws price labels on a real canvas
// and hands back the jobs the desktop till would send to the printer. Bundled
// by the spec with esbuild — the app itself only reaches this code on the
// desktop till, which the e2e suite does not run.

import { bytesBase64, labelJobRows, type LabelPrinterSettings } from '../src/lib/labelRaster';
import type { PriceTag } from '../src/lib/priceTag';
import type { LabelSpec } from '../src/lib/priceTagMedia';
import { drawLabel, planDirect } from '../src/modules/products/lib/labelPrint';

export interface ProbeJob {
  rows: number;
  feedRows: number;
  data: string;
}

export type ProbeResult =
  | { ok: false; reason: string }
  | {
      ok: true;
      headDots: number;
      leftDots: number;
      ahead: boolean;
      stripRows: number;
      contentRows: number;
      warnings: string[];
      jobs: ProbeJob[];
    };

function probe(label: LabelSpec, settings: LabelPrinterSettings, tags: PriceTag[]): ProbeResult {
  const planned = planDirect(label, settings);
  if (!planned.ok) return { ok: false, reason: planned.reason };
  const { plan } = planned;
  const pictures = tags.map((tag) => drawLabel(tag, plan));
  const lead = plan.frame.ahead ? 1 : 0;
  const jobs: ProbeJob[] = [];
  for (let j = 0; j < tags.length + lead; j += 1) {
    const job = labelJobRows(plan.frame, j, pictures[j - lead] ?? null, pictures[j - lead + 1] ?? null, plan.headDots);
    jobs.push({ rows: job.rows, feedRows: job.feedRows, data: bytesBase64(job.data) });
  }
  return {
    ok: true,
    headDots: plan.headDots,
    leftDots: plan.leftDots,
    ahead: plan.frame.ahead,
    stripRows: plan.frame.stripRows,
    contentRows: plan.frame.contentRows,
    warnings: plan.warnings,
    jobs,
  };
}

(window as unknown as { labelProbe: typeof probe }).labelProbe = probe;
