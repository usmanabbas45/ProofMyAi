import { json } from "@/lib/api";
import { rateLimit } from "@/lib/security";
import { receiveTestRecord } from "@/lib/testrecords";

/** A workflow's last step calls this (GET or POST) when a ProofMyAI test record reaches it. The id is the secret. */
async function handle(id: string) {
  if (!rateLimit(`tr:${id}`, 30, 60000)) return json({ error: "Too many calls" }, 429);
  const t = await receiveTestRecord(id);
  return t ? json({ ok: true }) : json({ error: "Unknown or already received test record" }, 404);
}

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle((await params).id);
}
export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  return handle((await params).id);
}
