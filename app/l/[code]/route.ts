import { NextResponse, type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { parseJson } from "@/lib/json";
import { buildUtmUrl, deviceTypeFromUserAgent, referrerHost, type UtmParams } from "@/lib/utm";

export const dynamic = "force-dynamic";

/** Public tracked-link redirect. Logs only referrer host and coarse device type — no IP, no full user agent. */
export async function GET(req: NextRequest, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const link = /^[A-Za-z0-9]{4,16}$/.test(code) ? await db.trackedLink.findUnique({ where: { trackingCode: code } }) : null;
  if (!link) {
    return new NextResponse(
      `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Link not found</title></head>
<body style="font-family:system-ui,sans-serif;background:#f8f8f7;color:#18181b;display:grid;place-items:center;min-height:100vh;margin:0">
<main style="text-align:center;padding:24px"><h1 style="font-size:20px;margin:0 0 8px">This link isn't available</h1>
<p style="color:#6b6b73;margin:0">It may have been removed or mistyped.</p></main></body></html>`,
      { status: 404, headers: { "content-type": "text/html; charset=utf-8" } },
    );
  }

  let target = link.destinationUrl;
  try {
    target = buildUtmUrl(link.destinationUrl, parseJson<Partial<UtmParams>>(link.utmParameters, {}));
  } catch {
    // Fall back to the raw destination if stored params are malformed.
  }

  try {
    await db.$transaction([
      db.linkClick.create({
        data: {
          trackedLinkId: link.id,
          referrerHost: referrerHost(req.headers.get("referer")),
          deviceType: deviceTypeFromUserAgent(req.headers.get("user-agent")),
        },
      }),
      db.trackedLink.update({ where: { id: link.id }, data: { clickCount: { increment: 1 } } }),
    ]);
  } catch (err) {
    // Never block the redirect on logging failures.
    console.error("[tracked-link] failed to record click", err);
  }

  return NextResponse.redirect(target, { status: 302, headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer-when-downgrade" } });
}
