import { NextResponse, type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { authorize, ForbiddenError } from "@/lib/workspace";
import { logAudit } from "@/lib/activity";

export const dynamic = "force-dynamic";

function csvCell(value: unknown): string {
  let s = value === null || value === undefined ? "" : value instanceof Date ? value.toISOString() : String(value);
  // Neutralise spreadsheet formula injection.
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export async function GET(req: NextRequest) {
  try {
    const ctx = await authorize("revenue.manage");
    const status = req.nextUrl.searchParams.get("status");
    const leads = await db.lead.findMany({
      where: { workspaceId: ctx.workspace.id, ...(status && { status }) },
      orderBy: { createdAt: "desc" },
      include: { campaign: { select: { name: true } }, trackedLink: { select: { label: true } } },
    });
    const header = ["Name", "Contact", "Source", "Status", "Value", "Currency", "Campaign", "Tracked link", "Notes", "Created at"];
    const rows = leads.map((l) =>
      [l.name, l.contact, l.source, l.status, l.valueAmount, l.currency, l.campaign?.name, l.trackedLink?.label, l.notes, l.createdAt].map(csvCell).join(","),
    );
    await logAudit(ctx.workspace.id, ctx.user.id, "leads.exported", "lead", null, { count: leads.length });
    return new NextResponse([header.join(","), ...rows].join("\r\n"), {
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="leads-${new Date().toISOString().slice(0, 10)}.csv"`,
        "cache-control": "no-store",
      },
    });
  } catch (err) {
    if (err instanceof ForbiddenError) return NextResponse.json({ error: err.message }, { status: 403 });
    throw err;
  }
}
