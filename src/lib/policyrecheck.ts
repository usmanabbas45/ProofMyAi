import { all, get, run } from "./db";
import { raiseIncident, resolveIncidents } from "./incidents";
import { buildKbIndex } from "./judge/features";
import { heuristicGrade } from "./judge/heuristic";
import { aiForProject, llmGradeConversation } from "./judge/llm";
import type { Exchange, Grade } from "./judge/types";
import { kbDocs, NOT_STORED } from "./audit/run";
import { runSuite } from "./tests/runner";
import { truncate } from "./text";

/**
 * When a help article changes (a return window moves from 14 to 30 days), answers the bot already gave were graded
 * "correct" against the old version. Right after the change, re-grade the recent answers that relied on that article
 * against the new version, flag test questions whose expected answer still quotes the old policy, and re-run the
 * bot's test suite now instead of waiting for the nightly run.
 */

export const RECHECK_DAYS = 7;
export const RECHECK_MAX = 40;

export interface RecheckItem { itemId: number; question: string; answer: string; verdict: string; reason: string }
export interface StaleTest { id: number; question: string; facts: string[] }
export interface PolicyRecheck {
  id: number; project_id: number; doc_id: number; title: string; version: number; status: "running" | "done" | "failed";
  checked: number; now_wrong: number; items_json: string; stale_tests_json: string; tests_run: number; tests_failed: number;
  error: string | null; created_at: string; finished_at: string | null;
}

// Facts that tend to carry a policy: amounts, periods and percentages ("14 days", "£3.95", "20%").
const FACT = /[£$€]\s?\d+(?:[.,]\d+)?|\d+(?:[.,]\d+)?\s*(?:%|percent|days?|hours?|weeks?|months?|years?|working days?|business days?)\b/gi;
const facts = (text: string) => [...new Set((text.match(FACT) ?? []).map((f) => f.toLowerCase().replace(/\s+/g, " ").trim()))];

/** Facts in the removed lines that no longer appear anywhere in the added ones. */
export function goneFacts(removed: string[], added: string[]): string[] {
  const now = new Set(facts(added.join(" ")));
  return facts(removed.join(" ")).filter((f) => !now.has(f));
}

/** Test questions whose expected answer still quotes a fact the new policy dropped. */
export function staleTests(projectId: number, gone: string[]): StaleTest[] {
  if (!gone.length) return [];
  return all<{ id: number; question: string; expected: string }>("SELECT id, question, expected FROM test_cases WHERE project_id = ?", projectId)
    .map((c) => ({ id: c.id, question: c.question, facts: facts(c.expected).filter((f) => gone.includes(f)) }))
    .filter((c) => c.facts.length > 0);
}

export function latestRecheck(projectId: number, docId: number): PolicyRecheck | null {
  return get<PolicyRecheck>("SELECT * FROM policy_rechecks WHERE project_id = ? AND doc_id = ? ORDER BY id DESC LIMIT 1", projectId, docId) ?? null;
}

/** Starts a re-check row and returns its id; `runRecheck` fills it in. */
export function startRecheck(projectId: number, docId: number): number | null {
  const doc = get<{ title: string; version: number }>("SELECT title, version FROM kb_docs WHERE id = ? AND project_id = ?", docId, projectId);
  if (!doc) return null;
  return run("INSERT INTO policy_rechecks (project_id, doc_id, title, version, created_at) VALUES (?, ?, ?, ?, ?)",
    projectId, docId, doc.title, doc.version, new Date().toISOString()).lastInsertRowid;
}

type Grader = (e: Exchange) => Promise<Grade>;

export async function runRecheck(recheckId: number, opts: { removed?: string[]; added?: string[]; grader?: Grader; runTests?: boolean } = {}): Promise<PolicyRecheck> {
  const r = get<PolicyRecheck>("SELECT * FROM policy_rechecks WHERE id = ?", recheckId)!;
  const projectId = r.project_id;
  try {
    const items = all<{ id: number; conversation_id: string; turn_index: number; question: string; answer: string }>(
      `SELECT i.id, i.conversation_id, i.turn_index, i.question, i.answer FROM audit_items i JOIN audits a ON a.id = i.audit_id
        WHERE a.project_id = ? AND i.source_doc = ? AND i.verdict = 'correct' AND i.question <> ?
          AND i.created_at >= datetime('now', ?) ORDER BY i.id DESC LIMIT ?`,
      projectId, r.title, NOT_STORED, `-${RECHECK_DAYS} days`, RECHECK_MAX,
    );
    const docs = kbDocs(projectId);
    const index = buildKbIndex(docs);
    const useAi = aiForProject(projectId);
    const grade: Grader = opts.grader ?? (async (e) => {
      if (useAi) {
        try { return (await llmGradeConversation([e], docs, { projectId, kind: "audit" }))[0]; } catch { /* fall back below */ }
      }
      return heuristicGrade(e, index);
    });
    const wrong: RecheckItem[] = [];
    for (const it of items) {
      const g = await grade({ conversationId: it.conversation_id, turnIndex: it.turn_index, question: it.question, answer: it.answer });
      if (g && g.verdict !== "correct" && g.severity !== "none") {
        wrong.push({ itemId: it.id, question: truncate(it.question, 200), answer: truncate(it.answer, 300), verdict: g.verdict, reason: truncate(g.reason, 300) });
      }
    }
    const stale = staleTests(projectId, goneFacts(opts.removed ?? [], opts.added ?? []));

    let testsRun = 0, testsFailed = 0;
    if (opts.runTests !== false) {
      for (const t of all<{ id: number }>("SELECT id FROM bot_targets WHERE project_id = ?", projectId)) {
        try {
          const res = await runSuite(t.id);
          testsRun += res.passed + res.failed;
          testsFailed += res.failed;
        } catch { /* no test questions yet, or the bot is unreachable: the nightly run reports that */ }
      }
    }

    run(`UPDATE policy_rechecks SET status = 'done', checked = ?, now_wrong = ?, items_json = ?, stale_tests_json = ?, tests_run = ?, tests_failed = ?, finished_at = ? WHERE id = ?`,
      items.length, wrong.length, JSON.stringify(wrong), JSON.stringify(stale), testsRun, testsFailed, new Date().toISOString(), recheckId);

    const key = `policy-recheck:${r.doc_id}`;
    resolveIncidents(projectId, key);
    if (wrong.length || stale.length) {
      // Distinct questions only: the same question often comes up in many conversations.
      const examples = wrong.filter((w, i) => wrong.findIndex((x) => x.question === w.question) === i).slice(0, 3).map((w) => `“${truncate(w.question, 90)}” → ${truncate(w.reason, 140)}`).join(" · ");
      const staleText = stale.length ? ` ${stale.length} test question${stale.length === 1 ? " still expects" : "s still expect"} the old policy (${[...new Set(stale.flatMap((s) => s.facts))].join(", ")}): update ${stale.length === 1 ? "it" : "them"} on the Chatbot tests page.` : "";
      await raiseIncident(projectId, {
        module: "chatbot", code: "POLICY_ANSWERS_OUTDATED", severity: wrong.length ? "high" : "medium",
        title: wrong.length
          ? `${wrong.length} recent answer${wrong.length === 1 ? " no longer matches" : "s no longer match"} the updated "${r.title}"`
          : `Test questions still expect the old "${r.title}"`,
        detail: `${wrong.length ? `Re-checked ${items.length} answers from the last ${RECHECK_DAYS} days that relied on "${r.title}" (now v${r.version}). ${wrong.length} were right under the old version and are wrong now. ${examples}. Customers may have been told the old policy: consider following up.` : `All ${items.length} recent answers still hold.`}${staleText}`,
        dedupeKey: key,
      });
    }
  } catch (err) {
    run("UPDATE policy_rechecks SET status = 'failed', error = ?, finished_at = ? WHERE id = ?", truncate(err instanceof Error ? err.message : String(err), 300), new Date().toISOString(), recheckId);
  }
  return get<PolicyRecheck>("SELECT * FROM policy_rechecks WHERE id = ?", recheckId)!;
}
