import { NextResponse } from "next/server";
import { env } from "@/lib/env";
import { safeEqual } from "@/lib/crypto";
import { sendWeeklyDigests } from "@/lib/digest/send";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Sends the weekly email digest. Run by Vercel Cron once a day: each run sends to the workspaces where
 * it is now Monday (their own zone), so everyone gets last week on their Monday. Protected by CRON_SECRET.
 */
async function run(req: Request) {
  const auth = req.headers.get("authorization") ?? "";
  if (!env.CRON_SECRET || !safeEqual(auth, `Bearer ${env.CRON_SECRET}`)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  return NextResponse.json(await sendWeeklyDigests());
}

export const GET = run;
export const POST = run;
