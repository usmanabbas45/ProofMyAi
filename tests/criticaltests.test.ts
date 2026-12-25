import { beforeEach, describe, expect, it, vi } from "vitest";

// The bot under test: answers about refunds wrongly, everything else right.
vi.mock("@/lib/security", async (orig) => ({
  ...(await orig<typeof import("@/lib/security")>()),
  safeFetch: vi.fn(async (_url: string, init?: RequestInit) => {
    const q = JSON.parse(String(init?.body)).message as string;
    const reply = /refund/i.test(q) ? "Refunds take 24 hours." : /hours/i.test(q) ? "We're open 9am to 5pm." : "Delivery takes 2 days.";
    return new Response(JSON.stringify({ reply }), { headers: { "content-type": "application/json" } });
  }),
}));

import { all, run } from "@/lib/db";
import { runSuite } from "@/lib/tests/runner";
import { suggestCritical } from "@/lib/testgen";
import { freshDb } from "./helpers";

let projectId: number;
let targetId: number;
beforeEach(() => {
  ({ projectId } = freshDb());
  run("UPDATE projects SET use_ai = 0 WHERE id = ?", projectId);
  targetId = Number(run(`INSERT INTO bot_targets (project_id, name, url, body_template, response_path) VALUES (?, 'Shop bot', 'https://bot.example/chat', '{"message": "{{question}}"}', 'reply')`, projectId).lastInsertRowid);
  const add = (q: string, expected: string, critical: number) => run("INSERT INTO test_cases (project_id, question, expected, must_not, critical) VALUES (?, ?, ?, '', ?)", projectId, q, expected, critical);
  for (let i = 0; i < 9; i++) add(`What are your opening hours? (${i})`, "9am", 0);
  add("How long do refunds take?", "5 business days", 1);
});
const open = () => all<{ code: string; severity: string; title: string }>("SELECT code, severity, title FROM incidents WHERE project_id = ? AND resolved = 0 ORDER BY id", projectId);

describe("critical test questions", () => {
  it("one failing critical question raises its own high alert, even at a 90% pass rate", async () => {
    const r = await runSuite(targetId);
    expect(r).toMatchObject({ passed: 9, failed: 1 });
    expect(open()).toEqual([
      { code: "TESTS_FAILING", severity: "medium", title: '1 of 10 chatbot tests failing on "Shop bot"' },
      { code: "CRITICAL_TEST_FAILED", severity: "high", title: 'Critical test failing on "Shop bot": How long do refunds take?' },
    ]);
    expect(r.results[0]).toMatchObject({ question: "How long do refunds take?", critical: true, pass: false }); // critical ones run first
  });

  it("clears the critical alert once critical questions pass", async () => {
    await runSuite(targetId);
    run("UPDATE test_cases SET critical = 0 WHERE project_id = ?", projectId);
    await runSuite(targetId);
    expect(open().map((i) => i.code)).toEqual(["TESTS_FAILING"]);
  });

  it("suggests critical for money, legal and safety questions only", () => {
    expect(suggestCritical("Can I get a refund on a sale item?")).toBe(true);
    expect(suggestCritical("Is my personal data shared?")).toBe(true);
    expect(suggestCritical("Anything", "", "safety")).toBe(true);
    expect(suggestCritical("What are your opening hours?")).toBe(false);
  });
});
