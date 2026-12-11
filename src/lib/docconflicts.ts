import crypto from "node:crypto";
import { all, get, run } from "./db";
import { raiseIncident, resolveIncidents } from "./incidents";
import { verifyQuote } from "./judge/evidence";
import { aiForProject, llmFindDocConflicts } from "./judge/llm";
import type { KbDoc } from "./judge/types";
import { truncate } from "./text";

/**
 * Help pages that contradict each other: the sale page says sale items are final, the returns page says every item
 * gets a full refund. The bot cannot be right while the business's own pages disagree, so the pages are compared
 * whenever they change, the owner is told which pages to fix, and the judge marks answers caught in the middle as
 * "your pages conflict" instead of blaming the bot.
 */

export interface Conflict { doc_a: string; doc_b: string; quote_a: string; quote_b: string; topic: string; explanation: string }
export interface StoredConflict extends Conflict { id: number; project_id: number; status: "open" | "dismissed"; created_at: string }
type Finder = (docs: KbDoc[], projectId: number) => Promise<Conflict[]>;

const INCIDENT_KEY = "docs-conflict";
const sha = (s: string) => crypto.createHash("sha256").update(s).digest("hex");
const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
const fingerprint = (c: Conflict) => sha([norm(c.quote_a), norm(c.quote_b)].sort().join("\n")).slice(0, 32);

// "Items can be returned within 30 days", "you have 14 days to return": the return window is the conflict that costs
// money most often, and it can be caught without AI.
const RETURN_WINDOW = /[^.!?\n]*\b(?:return|refund|exchange)\w*\b[^.!?\n]*?\b(\d{1,3})\s*(working days?|business days?|days?)\b[^.!?\n]*[.!?]?|[^.!?\n]*\b(\d{1,3})\s*(working days?|business days?|days?)\b[^.!?\n]*?\b(?:to return|return window|for a refund|to request a refund)\b[^.!?\n]*[.!?]?/gi;
const PROCESSING = /\b(?:take|takes|taking|processed|processing|arrive|arrives|issued|appear|reach)\b/i;

/** Return windows that differ between two articles ("within 30 days" vs "within 14 days"). */
export function returnWindowConflicts(docs: KbDoc[]): Conflict[] {
  const windows: { doc: string; days: number; unit: string; quote: string }[] = [];
  for (const d of docs) {
    for (const m of d.content.matchAll(RETURN_WINDOW)) {
      const quote = m[0].trim();
      if (PROCESSING.test(quote)) continue; // "refunds take 5 days" is how long a refund takes, not the window
      const days = Number(m[1] ?? m[3]);
      const unit = (m[2] ?? m[4]).toLowerCase().replace(/s$/, "");
      windows.push({ doc: d.title, days, unit: unit.includes("day") && unit !== "day" ? unit : "day", quote: truncate(quote, 250) });
    }
  }
  const out: Conflict[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < windows.length; i++) {
    for (let j = i + 1; j < windows.length; j++) {
      const a = windows[i], b = windows[j];
      if (a.doc === b.doc || a.unit !== b.unit || a.days === b.days) continue;
      const k = [a.doc, b.doc].sort().join("|");
      if (seen.has(k)) continue;
      seen.add(k);
      out.push({
        doc_a: a.doc, doc_b: b.doc, quote_a: a.quote, quote_b: b.quote, topic: "Returns & Refunds",
        explanation: `"${a.doc}" gives a ${a.days}-${a.unit} return window and "${b.doc}" gives ${b.days} ${a.unit}s. Make both pages say the same.`,
      });
    }
  }
  return out;
}

/** Keeps only conflicts whose quotes really appear in the articles they name. */
function verified(docs: KbDoc[], found: Conflict[]): Conflict[] {
  const byTitle = new Map(docs.map((d) => [d.title, d]));
  return found.flatMap((c) => {
    const a = byTitle.get(c.doc_a), b = byTitle.get(c.doc_b);
    if (!a || !b || a === b) return [];
    const qa = verifyQuote(c.quote_a, [a]), qb = verifyQuote(c.quote_b, [b]);
    if (!qa || !qb) return [];
    return [{ ...c, quote_a: qa.quote, quote_b: qb.quote, topic: truncate(c.topic.trim() || "Policy", 40), explanation: truncate(c.explanation.trim(), 300) }];
  });
}

const defaultFinder: Finder = async (docs, projectId) => {
  const rules = returnWindowConflicts(docs);
  if (!aiForProject(projectId) || docs.length < 2) return rules;
  try {
    return [...rules, ...(await llmFindDocConflicts(docs, { projectId, kind: "audit" }))];
  } catch {
    return rules;
  }
};

export function openConflicts(projectId: number): StoredConflict[] {
  return all<StoredConflict>("SELECT * FROM doc_conflicts WHERE project_id = ? AND status = 'open' ORDER BY id", projectId);
}

/**
 * Compares the project's help articles when they changed since the last check (or when forced). Conflicts that are
 * gone are removed, dismissed ones stay dismissed, and one incident lists what's still open.
 */
export async function checkDocConflicts(projectId: number, opts: { force?: boolean; finder?: Finder } = {}): Promise<StoredConflict[] | null> {
  const docs = all<KbDoc>("SELECT title, content FROM kb_docs WHERE project_id = ? ORDER BY id", projectId);
  const hash = sha(JSON.stringify(docs));
  const last = get<{ h: string | null }>("SELECT kb_conflicts_hash AS h FROM projects WHERE id = ?", projectId)?.h;
  if (!opts.force && last === hash) return null;
  const found = docs.length < 2 ? [] : verified(docs, await (opts.finder ?? defaultFinder)(docs, projectId));

  const keep = new Set<string>();
  const now = new Date().toISOString();
  for (const c of found) {
    const fp = fingerprint(c);
    if (keep.has(fp)) continue;
    keep.add(fp);
    run(`INSERT INTO doc_conflicts (project_id, fingerprint, doc_a, doc_b, quote_a, quote_b, topic, explanation, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (project_id, fingerprint) DO NOTHING`,
      projectId, fp, c.doc_a, c.doc_b, c.quote_a, c.quote_b, c.topic, c.explanation, now);
  }
  // Conflicts that no longer show up in the current pages are fixed.
  for (const row of all<{ id: number; fingerprint: string }>("SELECT id, fingerprint FROM doc_conflicts WHERE project_id = ?", projectId)) {
    if (!keep.has(row.fingerprint)) run("DELETE FROM doc_conflicts WHERE id = ?", row.id);
  }
  run("UPDATE projects SET kb_conflicts_hash = ? WHERE id = ?", hash, projectId);
  await syncIncident(projectId);
  return openConflicts(projectId);
}

export async function dismissConflict(projectId: number, id: number): Promise<boolean> {
  const changed = run("UPDATE doc_conflicts SET status = 'dismissed' WHERE id = ? AND project_id = ? AND status = 'open'", id, projectId).changes > 0;
  if (changed) await syncIncident(projectId);
  return changed;
}

async function syncIncident(projectId: number) {
  const open = openConflicts(projectId);
  if (!open.length) return resolveIncidents(projectId, INCIDENT_KEY);
  const list = open.slice(0, 3).map((c) => `"${c.doc_a}": “${truncate(c.quote_a, 110)}” vs "${c.doc_b}": “${truncate(c.quote_b, 110)}”`).join(" · ");
  const title = open.length === 1 ? `Two help pages disagree about ${open[0].topic.toLowerCase()}` : `${open.length} places where your help pages disagree`;
  const detail = `Your bot can't be right while your own pages say different things, and answers that follow either page are marked "your pages conflict". ${list}. Fix the pages in Chatbot audits → Knowledge base, then update your bot's knowledge too.`;
  // Already alerted: keep the open incident up to date without pinging the owner again.
  if (run("UPDATE incidents SET title = ?, detail = ? WHERE project_id = ? AND dedupe_key = ? AND resolved = 0", title, detail, projectId, INCIDENT_KEY).changes) return;
  await raiseIncident(projectId, { module: "chatbot", code: "DOCS_CONFLICT", severity: "medium", title, detail, dedupeKey: INCIDENT_KEY });
}
