import { beforeEach, describe, expect, it } from "vitest";
import { all, get } from "@/lib/db";
import { addTestRecord, receiveTestRecord, runDueTestRecords, sendTestRecord, type TestRecord } from "@/lib/testrecords";
import { freshDb } from "./helpers";

let projectId: number;
beforeEach(() => ({ projectId } = freshDb()));

const open = () => all<{ code: string; title: string }>("SELECT code, title FROM incidents WHERE project_id = ? AND resolved = 0", projectId);
const row = (id: number) => get<TestRecord>("SELECT * FROM test_records WHERE id = ?", id)!;
const sentBodies: Record<string, unknown>[] = [];
const okFetch = async (_url: string, init?: RequestInit) => { sentBodies.push(JSON.parse(String(init?.body))); return new Response("ok"); };

describe("test records", () => {
  it("sends a known record with a return URL and marks it as come through when the workflow calls back", async () => {
    sentBodies.length = 0;
    const t = addTestRecord(projectId, "Order sync", "https://example.com/webhook/orders", 360, 15);
    const now = new Date("2026-12-01T10:00:00Z");
    expect(await sendTestRecord(t, okFetch, now)).toBe(true);
    const body = sentBodies[0] as { proofmyai_test: boolean; test_id: string; return_url: string };
    expect(body.proofmyai_test).toBe(true);
    expect(body.return_url).toContain(`/api/tr/${body.test_id}`);
    expect(row(t.id).status).toBe("waiting");
    await receiveTestRecord(body.test_id, new Date(now.getTime() + 42000));
    expect(row(t.id)).toMatchObject({ status: "ok", last_ms: 42000, pending_id: null });
    expect(await receiveTestRecord(body.test_id)).toBeNull(); // single use
  });

  it("alerts when the record goes in but never comes out, and clears when the next one arrives", async () => {
    sentBodies.length = 0;
    const t = addTestRecord(projectId, "Order sync", "https://example.com/webhook/orders", 60, 15);
    const t0 = new Date("2026-12-01T10:00:00Z");
    await runDueTestRecords(t0, okFetch);
    expect(row(t.id).status).toBe("waiting");
    expect(await runDueTestRecords(new Date(t0.getTime() + 10 * 60000), okFetch)).toEqual({ sent: 0, lost: 0 });
    expect(await runDueTestRecords(new Date(t0.getTime() + 16 * 60000), okFetch)).toEqual({ sent: 0, lost: 1 });
    expect(open()).toMatchObject([{ code: "TEST_RECORD_LOST", title: 'Test record "Order sync" went in but never came out' }]);
    // An hour later the next one is sent and comes through.
    expect((await runDueTestRecords(new Date(t0.getTime() + 61 * 60000), okFetch)).sent).toBe(1);
    await receiveTestRecord((sentBodies[1] as { test_id: string }).test_id);
    expect(open()).toEqual([]);
  });

  it("alerts straight away when the trigger URL refuses the record", async () => {
    const t = addTestRecord(projectId, "Lead router", "https://example.com/webhook/leads", 360, 15);
    expect(await sendTestRecord(t, async () => new Response("gone", { status: 404 }))).toBe(false);
    expect(open()).toMatchObject([{ code: "TEST_RECORD_FAILED" }]);
    expect(row(t.id).last_error).toContain("404");
  });

  it("never sends for demo projects", async () => {
    sentBodies.length = 0;
    addTestRecord(projectId, "Order sync", "https://example.com/webhook/orders", 60, 15);
    const { run } = await import("@/lib/db");
    run("UPDATE projects SET is_demo = 1 WHERE id = ?", projectId);
    expect(await runDueTestRecords(new Date(), okFetch)).toEqual({ sent: 0, lost: 0 });
    expect(sentBodies).toEqual([]);
  });
});
