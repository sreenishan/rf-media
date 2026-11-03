import { NextResponse } from "next/server";
import { env } from "@/lib/env";
import { safeEqual } from "@/lib/crypto";
import { runDueJobs } from "@/lib/jobs/runner";

export const dynamic = "force-dynamic";

/** Called by a scheduler (cron, `npm run worker`). Protected by CRON_SECRET. */
export async function POST(req: Request) {
  const auth = req.headers.get("authorization") ?? "";
  if (!env.CRON_SECRET || !safeEqual(auth, `Bearer ${env.CRON_SECRET}`)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const results = await runDueJobs(25);
  return NextResponse.json({ processed: results.length, results });
}
