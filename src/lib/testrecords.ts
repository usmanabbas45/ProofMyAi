import { all, get, run } from "./db";
import { raiseIncident, resolveIncidents } from "./incidents";
import { logLiveEvent } from "./liveevents";
import { randomToken, safeFetch } from "./security";
import { SITE_URL } from "./seo";

/**
 * Test records (a canary): on a schedule ProofMyAI sends one known test record into a workflow's trigger URL and
 * waits for the workflow to call the record's return URL at its last step. If the record never comes out the other
 * end, something in between is broken, even when every run reports "success" and real volume is too uneven to judge.
 */
export const TEST_RECORD_EVERY = [60, 360, 1440] as const;
export const TEST_RECORD_TIMEOUT = [5, 15, 60] as const;

export interface TestRecord {
  id: number; project_id: number; name: string; trigger_url: string; every_min: number; timeout_min: number;
  status: "new" | "waiting" | "ok" | "failed"; pending_id: string | null; sent_at: string | null;
  last_ok_at: string | null; last_ms: number | null; last_error: string | null; created_at: string;
}

type Fetcher = (url: string, init?: RequestInit, timeoutMs?: number) => Promise<Response>;
const key = (t: { id: number }) => `tr:${t.id}`;
export const returnUrl = (pendingId: string) => `${SITE_URL}/api/tr/${pendingId}`;

export function addTestRecord(projectId: number, name: string, triggerUrl: string, everyMin: number, timeoutMin: number): TestRecord {
  const id = run(
    "INSERT INTO test_records (project_id, name, trigger_url, every_min, timeout_min, created_at) VALUES (?, ?, ?, ?, ?, ?)",
    projectId, name, triggerUrl,
    (TEST_RECORD_EVERY as readonly number[]).includes(everyMin) ? everyMin : 360,
    (TEST_RECORD_TIMEOUT as readonly number[]).includes(timeoutMin) ? timeoutMin : 15,
    new Date().toISOString(),
  ).lastInsertRowid;
  return get<TestRecord>("SELECT * FROM test_records WHERE id = ?", id)!;
}

/** Send one test record now. Returns false (and opens an incident) when the trigger URL refuses it. */
export async function sendTestRecord(t: TestRecord, fetcher: Fetcher = safeFetch, now = new Date()): Promise<boolean> {
  const pendingId = `tr_${randomToken(18)}`;
  const body = { proofmyai_test: true, test_id: pendingId, name: t.name, return_url: returnUrl(pendingId), sent_at: now.toISOString() };
  let error: string | null = null;
  try {
    const res = await fetcher(t.trigger_url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }, 15000);
    if (!res.ok) error = `The trigger URL answered ${res.status}.`;
  } catch (err) {
    error = `Couldn't reach the trigger URL: ${err instanceof Error ? err.message : String(err)}`.slice(0, 300);
  }
  if (error) {
    run("UPDATE test_records SET status = 'failed', last_error = ?, sent_at = ?, pending_id = NULL WHERE id = ?", error, now.toISOString(), t.id);
    logLiveEvent(t.project_id, "workflows", "bad", `Test record "${t.name}" couldn't be sent`, error, now);
    await raiseIncident(t.project_id, {
      module: "workflows", code: "TEST_RECORD_FAILED", severity: "high", title: `Test record "${t.name}" couldn't be sent`,
      detail: `${error} Check that the workflow is active and its webhook URL is still the same.`, dedupeKey: key(t),
    });
    return false;
  }
  run("UPDATE test_records SET status = 'waiting', pending_id = ?, sent_at = ?, last_error = NULL WHERE id = ?", pendingId, now.toISOString(), t.id);
  return true;
}

/** The workflow's last step calls the return URL. A late arrival still counts, and says it was late. */
export async function receiveTestRecord(pendingId: string, now = new Date()): Promise<TestRecord | null> {
  const t = get<TestRecord>("SELECT * FROM test_records WHERE pending_id = ?", pendingId);
  if (!t) return null;
  const ms = t.sent_at ? Math.max(0, now.getTime() - Date.parse(t.sent_at)) : null;
  const late = t.status === "failed";
  run("UPDATE test_records SET status = 'ok', pending_id = NULL, last_ok_at = ?, last_ms = ?, last_error = NULL WHERE id = ?", now.toISOString(), ms, t.id);
  if (late || t.status === "new") {
    logLiveEvent(t.project_id, "workflows", "ok", late ? `Test record "${t.name}" arrived late` : `Test record "${t.name}" came through`,
      ms != null ? `It took ${Math.round(ms / 1000)}s from trigger to the last step.` : "It reached the last step.", now);
  }
  resolveIncidents(t.project_id, key(t));
  return t;
}

/** Every minute: report records that never came out, then send the next ones that are due. */
export async function runDueTestRecords(now = new Date(), fetcher?: Fetcher): Promise<{ sent: number; lost: number }> {
  const records = all<TestRecord>("SELECT t.* FROM test_records t JOIN projects p ON p.id = t.project_id WHERE p.is_demo = 0");
  let sent = 0, lost = 0;
  for (const t of records) {
    const sentAt = t.sent_at ? Date.parse(t.sent_at) : 0;
    if (t.status === "waiting" && now.getTime() - sentAt > t.timeout_min * 60000) {
      lost++;
      run("UPDATE test_records SET status = 'failed', last_error = ? WHERE id = ?", `Sent ${Math.round((now.getTime() - sentAt) / 60000)} minutes ago and never reached the last step.`, t.id);
      logLiveEvent(t.project_id, "workflows", "bad", `Test record "${t.name}" never came through`, `No return call within ${t.timeout_min} minutes.`, now);
      await raiseIncident(t.project_id, {
        module: "workflows", code: "TEST_RECORD_LOST", severity: "high", title: `Test record "${t.name}" went in but never came out`,
        detail: `ProofMyAI sent a known test record to the workflow's trigger and it didn't reach the last step within ${t.timeout_min} minutes. The workflow may still report "success": check the step that filters, transforms or calls an outside API.`,
        dedupeKey: key(t),
      });
      continue;
    }
    if (t.status === "waiting") continue;
    if (t.sent_at && now.getTime() - sentAt < t.every_min * 60000) continue;
    // Claim it first, so the minute timer and the cron route never both send the same record.
    const claimed = run("UPDATE test_records SET sent_at = ? WHERE id = ? AND sent_at IS ?", now.toISOString(), t.id, t.sent_at).changes;
    if (!claimed) continue;
    if (await sendTestRecord(t, fetcher, now)) sent++;
  }
  return { sent, lost };
}
