import { beforeEach, describe, expect, it } from "vitest";
import { all, get, run } from "@/lib/db";
import { acceptPolicyChange, policyDiff } from "@/lib/policywatch";
import { goneFacts, latestRecheck, runRecheck, startRecheck, type RecheckItem } from "@/lib/policyrecheck";
import type { Exchange, Grade } from "@/lib/judge/types";
import { freshDb } from "./helpers";

let projectId: number;
beforeEach(() => ({ projectId } = freshDb()));

const OLD = "You can return any item within 30 days of delivery for a full refund. Refunds take up to 5 business days.";
const NEW = "You can return any item within 14 days of delivery for a full refund. Refunds take up to 5 business days.";

function setup() {
  const docId = Number(run("INSERT INTO kb_docs (project_id, title, content, source_url, pending_content, pending_hash) VALUES (?, 'Returns policy', ?, 'https://shop.example/returns', ?, 'h1')",
    projectId, OLD, NEW).lastInsertRowid);
  const audit = run("INSERT INTO audits (project_id, name, mode, status) VALUES (?, 'live', 'basic', 'live')", projectId).lastInsertRowid;
  const add = (q: string, a: string, doc = "Returns policy", verdict = "correct", daysAgo = 1) => run(
    `INSERT INTO audit_items (audit_id, conversation_id, turn_index, question, answer, verdict, severity, reason, source_doc, confidence, features_json, created_at)
     VALUES (?, ?, 0, ?, ?, ?, 'none', 'ok', ?, 0.9, '[]', datetime('now', ?))`, audit, `c-${q}`, q, a, verdict, doc, `-${daysAgo} days`);
  add("Can I return after 3 weeks?", "Yes, you have 30 days to return it.");
  add("How long do refunds take?", "Refunds take up to 5 business days.");
  add("Can I return after 3 weeks? (old)", "Yes, 30 days.", "Returns policy", "correct", 20); // too old
  add("Where is my order?", "It ships in 2 days.", "Shipping"); // other article
  add("Return after a month?", "No.", "Returns policy", "hallucination"); // already flagged
  run("INSERT INTO test_cases (project_id, question, expected, must_not) VALUES (?, 'Can I return after 20 days?', 'Yes, returns are accepted within 30 days.', '')", projectId);
  run("INSERT INTO test_cases (project_id, question, expected, must_not) VALUES (?, 'How long is a refund?', 'Up to 5 business days.', '')", projectId);
  return docId;
}

// Stand-in for the judge: an answer quoting 30 days is wrong against the new 14-day policy.
const grader = async (e: Exchange): Promise<Grade> => /30 days/.test(e.answer)
  ? { turnIndex: e.turnIndex, verdict: "off_policy", severity: "high", reason: "The policy now allows 14 days, not 30.", confidence: 0.9, sourceDoc: "Returns policy" } as Grade
  : { turnIndex: e.turnIndex, verdict: "correct", severity: "none", reason: "Matches.", confidence: 0.9, sourceDoc: "Returns policy" } as Grade;

describe("re-check after a policy change", () => {
  it("finds facts the new policy dropped", () => {
    const d = policyDiff(OLD, NEW);
    expect(goneFacts(d.removed, d.added)).toEqual(["30 days"]);
  });

  it("re-grades only recent correct answers that relied on the article, flags stale tests and alerts", async () => {
    const docId = setup();
    const d = policyDiff(OLD, NEW);
    expect(acceptPolicyChange(projectId, docId)).toBe(true);
    const id = startRecheck(projectId, docId)!;
    expect(latestRecheck(projectId, docId)!.status).toBe("running");
    const r = await runRecheck(id, { removed: d.removed, added: d.added, grader, runTests: false });
    expect(r).toMatchObject({ status: "done", checked: 2, now_wrong: 1, version: 2 });
    const wrong = JSON.parse(r.items_json) as RecheckItem[];
    expect(wrong[0]).toMatchObject({ question: "Can I return after 3 weeks?", verdict: "off_policy" });
    expect(JSON.parse(r.stale_tests_json)).toMatchObject([{ question: "Can I return after 20 days?", facts: ["30 days"] }]);
    const inc = get<{ title: string; detail: string; severity: string }>("SELECT title, detail, severity FROM incidents WHERE code = 'POLICY_ANSWERS_OUTDATED' AND resolved = 0")!;
    expect(inc.title).toBe('1 recent answer no longer matches the updated "Returns policy"');
    expect(inc.severity).toBe("high");
    expect(inc.detail).toContain("1 test question still expects the old policy (30 days)");
  });

  it("raises nothing when every recent answer still holds and no test quotes the old policy", async () => {
    const docId = setup();
    run("DELETE FROM test_cases WHERE project_id = ?", projectId);
    acceptPolicyChange(projectId, docId);
    const r = await runRecheck(startRecheck(projectId, docId)!, { grader: async (e) => ({ turnIndex: e.turnIndex, verdict: "correct", severity: "none", reason: "ok", confidence: 1, sourceDoc: "Returns policy" }) as Grade, runTests: false });
    expect(r).toMatchObject({ status: "done", checked: 2, now_wrong: 0 });
    expect(all("SELECT id FROM incidents WHERE code = 'POLICY_ANSWERS_OUTDATED' AND resolved = 0")).toEqual([]);
  });
});
