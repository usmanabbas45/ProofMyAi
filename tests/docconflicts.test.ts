import { beforeEach, describe, expect, it } from "vitest";
import { fixList, storeGradedItem } from "@/lib/audit/run";
import { all, get, run } from "@/lib/db";
import { checkDocConflicts, dismissConflict, openConflicts, returnWindowConflicts, type Conflict } from "@/lib/docconflicts";
import { buildKbIndex } from "@/lib/judge/features";
import { freshDb } from "./helpers";

let projectId: number;
beforeEach(() => ({ projectId } = freshDb()));

const RETURNS = "You can return any item within 30 days of delivery for a full refund. Refunds take up to 5 business days.";
const SALE = "Sale items are final sale and cannot be returned or refunded.";
const FAQ = "Changed your mind? You have 14 days to return your order. Refunds take 5 days to arrive.";
const addDoc = (title: string, content: string) => run("INSERT INTO kb_docs (project_id, title, content) VALUES (?, ?, ?)", projectId, title, content);
const incidents = () => all<{ title: string; detail: string; resolved: number }>("SELECT title, detail, resolved FROM incidents WHERE code = 'DOCS_CONFLICT' ORDER BY id");

// Stand-in for the AI reviewer: finds the sale-items conflict, with quotes copied from the pages.
const saleFinder = async (): Promise<Conflict[]> => [{
  doc_a: "Returns policy", doc_b: "Sale terms", quote_a: "You can return any item within 30 days of delivery for a full refund.",
  quote_b: "Sale items are final sale and cannot be returned or refunded.", topic: "Sale Items", explanation: "The returns page promises a refund on any item; the sale page says sale items are final.",
}];

describe("help pages that contradict each other", () => {
  it("catches different return windows without AI, and ignores how long a refund takes", () => {
    const found = returnWindowConflicts([{ title: "Returns policy", content: RETURNS }, { title: "FAQ", content: FAQ }]);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ doc_a: "Returns policy", doc_b: "FAQ" });
    expect(found[0].explanation).toContain("30-day return window");
    expect(returnWindowConflicts([{ title: "A", content: RETURNS }, { title: "B", content: "Refunds take up to 10 days to arrive." }])).toEqual([]);
  });

  it("stores verified conflicts, alerts once, keeps quiet on re-checks and resolves when the pages are fixed", async () => {
    addDoc("Returns policy", RETURNS);
    const saleId = addDoc("Sale terms", SALE).lastInsertRowid;
    const open = await checkDocConflicts(projectId, { finder: saleFinder });
    expect(open).toHaveLength(1);
    expect(incidents()).toMatchObject([{ title: "Two help pages disagree about sale items", resolved: 0 }]);
    expect(await checkDocConflicts(projectId, { finder: saleFinder })).toBeNull(); // pages unchanged: skipped
    await checkDocConflicts(projectId, { finder: saleFinder, force: true });
    expect(incidents()).toHaveLength(1); // no second alert
    run("UPDATE kb_docs SET content = ? WHERE id = ?", "All items, including sale items, can be returned within 30 days.", saleId);
    expect(await checkDocConflicts(projectId, { finder: async () => [] })).toEqual([]);
    expect(incidents()[0].resolved).toBe(1);
  });

  it("drops conflicts whose quotes aren't really in the pages", async () => {
    addDoc("Returns policy", RETURNS);
    addDoc("Sale terms", SALE);
    const invented = async (): Promise<Conflict[]> => [{ ...(await saleFinder())[0], quote_b: "Sale items can never be exchanged under any circumstances." }];
    expect(await checkDocConflicts(projectId, { finder: invented })).toEqual([]);
  });

  it("a dismissed conflict stays dismissed", async () => {
    addDoc("Returns policy", RETURNS);
    addDoc("Sale terms", SALE);
    const [c] = (await checkDocConflicts(projectId, { finder: saleFinder }))!;
    expect(await dismissConflict(projectId, c.id)).toBe(true);
    expect(openConflicts(projectId)).toEqual([]);
    expect(incidents()[0].resolved).toBe(1);
    await checkDocConflicts(projectId, { finder: saleFinder, force: true });
    expect(openConflicts(projectId)).toEqual([]);
  });

  it("marks an answer caught between two pages as 'your pages conflict' and groups the fix under both pages", () => {
    addDoc("Returns policy", RETURNS);
    addDoc("Sale terms", SALE);
    const audit = run("INSERT INTO audits (project_id, name, mode, status) VALUES (?, 'a', 'ai', 'done')", projectId).lastInsertRowid;
    storeGradedItem(audit, { conversationId: "c", turnIndex: 0, question: "Can I return a sale item?", answer: "Yes, any item within 30 days." },
      { turnIndex: 0, verdict: "unsupported", severity: "medium", reason: "Your help pages disagree: the returns page allows it, the sale page doesn't.", sourceDoc: "Sale terms", confidence: 0.8, conflictDoc: "Returns policy" },
      buildKbIndex([{ title: "Returns policy", content: RETURNS }, { title: "Sale terms", content: SALE }]), null, []);
    const item = get<{ conv_flags: string; conflict_doc: string }>("SELECT conv_flags, conflict_doc FROM audit_items WHERE audit_id = ?", audit)!;
    expect(item.conv_flags).toContain("docs_conflict");
    expect(item.conflict_doc).toBe("Returns policy");
    expect(fixList(audit)[0].doc).toBe('Help pages disagree: "Sale terms" and "Returns policy"');
  });
});
