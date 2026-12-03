import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Razorpay subscription lifecycle (audit B9): the real webhook route, billing and settings actions and
 * database, with only Razorpay's API replaced by a stand-in for fetch.
 * - Deleting a workspace ends its paid subscription first, and deletes nothing if Razorpay can't confirm.
 * - A plan change sticks at the next charge: the subscription's current plan_id wins over checkout notes.
 * - Events from another subscription (an abandoned or older checkout) never change the current one.
 * - A newer subscription going live replaces a failed one (which is ended); a second one paid while the
 *   current is active is ended instead; one for a deleted workspace is ended.
 * - A plan set to end can't start a second checkout.
 */
const setup = vi.hoisted(() => {
  Object.assign(process.env, {
    RAZORPAY_KEY_ID: "rzp_test_key",
    RAZORPAY_KEY_SECRET: "rzp_test_secret",
    RAZORPAY_WEBHOOK_SECRET: "whsec_test",
    RAZORPAY_PLAN_STARTER_MONTHLY: "plan_starter_m",
    RAZORPAY_PLAN_STARTER_ANNUAL: "plan_starter_a",
    RAZORPAY_PLAN_GROWTH_MONTHLY: "plan_growth_m",
    RAZORPAY_PLAN_GROWTH_ANNUAL: "plan_growth_a",
    RAZORPAY_PLAN_AGENCY_MONTHLY: "plan_agency_m",
    RAZORPAY_PLAN_AGENCY_ANNUAL: "plan_agency_a",
  });
  return { ctx: null as unknown };
});
vi.mock("@/lib/workspace", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/workspace")>()),
  authorize: async () => setup.ctx,
}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("next/headers", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/headers")>()),
  cookies: async () => ({ get: () => undefined, delete: () => undefined, set: () => undefined }),
}));

import { createHmac } from "node:crypto";
import { NextRequest } from "next/server";
import { db } from "@/lib/db";
import { POST as webhook } from "@/app/api/billing/webhook/route";
import { deleteWorkspace } from "@/app/app/settings/actions";
import { startCheckout } from "@/app/app/billing/actions";
import { applyRazorpayEvent } from "@/lib/billing/webhook";
import { planFromRazorpayPlanId } from "@/lib/billing/razorpay";

const DAY = 86400_000;
let n = 0;

/** Razorpay's API, as far as these flows use it: cancel, fetch, create. `fail` makes every call fail. */
type RzpCall = { method: string; path: string; body: unknown };
const rzp = { calls: [] as RzpCall[], fail: false, status: new Map<string, string>() };
beforeEach(() => {
  rzp.calls = [];
  rzp.fail = false;
  rzp.status.clear();
  vi.stubGlobal("fetch", async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.hostname !== "api.razorpay.com") throw new Error(`unexpected fetch ${url}`);
    const path = url.pathname.replace(/^\/v1/, "");
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    rzp.calls.push({ method: init?.method ?? "GET", path, body });
    if (rzp.fail) return new Response(JSON.stringify({ error: { description: "Service unavailable" } }), { status: 503 });
    const cancel = path.match(/^\/subscriptions\/([^/]+)\/cancel$/);
    if (cancel) {
      const id = cancel[1]!;
      if (["cancelled", "completed", "expired"].includes(rzp.status.get(id) ?? "")) {
        return new Response(JSON.stringify({ error: { description: "Subscription is not cancellable in cancelled status." } }), { status: 400 });
      }
      rzp.status.set(id, "cancelled");
      return Response.json({ id, status: "cancelled" });
    }
    const get = path.match(/^\/subscriptions\/([^/]+)$/);
    if (get && (init?.method ?? "GET") === "GET") return Response.json({ id: get[1], status: rzp.status.get(get[1]!) ?? "active" });
    if (path === "/subscriptions") return Response.json({ id: `sub_new_${n++}`, status: "created", short_url: "https://rzp.io/i/test" });
    return Response.json({ id: "x", status: "active" });
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function workspaceWith(sub: { provider?: string; providerSubscriptionId?: string | null; planId?: string; status?: string; cancelAtPeriodEnd?: boolean } | null) {
  const user = await db.user.create({ data: { email: `billing${Date.now()}-${n++}@example.test`, name: "Owner", passwordHash: "x", emailVerifiedAt: new Date() } });
  const ws = await db.workspace.create({ data: { name: `Billing Bakery ${n++}`, ownerUserId: user.id, planId: sub?.planId ?? "growth" } });
  await db.workspaceMember.create({ data: { workspaceId: ws.id, userId: user.id, role: "owner" } });
  if (sub) {
    await db.subscription.create({
      data: {
        workspaceId: ws.id,
        provider: sub.provider ?? "razorpay",
        providerSubscriptionId: sub.providerSubscriptionId ?? null,
        planId: sub.planId ?? "growth",
        status: sub.status ?? "active",
        cancelAtPeriodEnd: sub.cancelAtPeriodEnd ?? false,
        currentPeriodStart: new Date(Date.now() - 5 * DAY),
        currentPeriodEnd: new Date(Date.now() + 25 * DAY),
      },
    });
  }
  setup.ctx = { user, workspace: ws, role: "owner", memberships: [], can: () => true };
  return ws;
}

/** Delivers a signed Razorpay webhook to the route. */
async function deliver(event: string, entity: Record<string, unknown>, payment?: Record<string, unknown>) {
  const now = Math.floor(Date.now() / 1000);
  const body = JSON.stringify({
    event,
    payload: { subscription: { entity: { current_start: now, current_end: now + 30 * 86400, ...entity } }, ...(payment && { payment: { entity: payment } }) },
  });
  const signature = createHmac("sha256", "whsec_test").update(body).digest("hex");
  const res = await webhook(new NextRequest("https://app.test/api/billing/webhook", { method: "POST", body, headers: { "x-razorpay-signature": signature, "x-razorpay-event-id": `evt_${n++}` } }));
  return (await res.json()) as { ok?: boolean; ignored?: boolean };
}

const subOf = (workspaceId: string) => db.subscription.findUniqueOrThrow({ where: { workspaceId } });
const cancelCalls = () => rzp.calls.filter((c) => c.path.endsWith("/cancel"));

describe("the plan a subscription is on", () => {
  it("reads it from the subscription's current Razorpay plan, not the notes written at checkout", () => {
    expect(planFromRazorpayPlanId("plan_agency_a")).toEqual({ planId: "agency", interval: "annual" });
    expect(planFromRazorpayPlanId("plan_unknown")).toBeNull();
    const entity = { id: "sub_1", plan_id: "plan_agency_m", notes: { workspace_id: "w1", plan_id: "starter" } };
    const charged = applyRazorpayEvent({ event: "subscription.charged", payload: { subscription: { entity } } }, new Date(), planFromRazorpayPlanId);
    expect(charged.patch).toMatchObject({ planId: "agency", interval: "monthly" });
    // Without a known plan ID, the notes still decide, as before.
    const old = applyRazorpayEvent({ event: "subscription.charged", payload: { subscription: { entity: { ...entity, plan_id: "plan_unknown" } } } }, new Date(), planFromRazorpayPlanId);
    expect(old.patch).toMatchObject({ planId: "starter" });
  });

  it("keeps a plan change at the next charge", async () => {
    const ws = await workspaceWith({ providerSubscriptionId: "sub_change", planId: "starter" });
    const notes = { workspace_id: ws.id, plan_id: "starter", interval: "monthly" };
    // Razorpay applied the change to Growth; the notes still say Starter.
    await deliver("subscription.updated", { id: "sub_change", plan_id: "plan_growth_m", notes });
    expect(await subOf(ws.id)).toMatchObject({ planId: "growth", status: "active" });
    await deliver("subscription.charged", { id: "sub_change", plan_id: "plan_growth_m", notes }, { id: `pay_${n++}`, amount: 199900, currency: "INR" });
    expect(await subOf(ws.id)).toMatchObject({ planId: "growth", status: "active" });
    expect(await db.workspace.findUniqueOrThrow({ where: { id: ws.id } })).toMatchObject({ planId: "growth" });
  });
});

describe("one current subscription per workspace", () => {
  it("ignores an abandoned checkout's cancellation instead of cancelling the active plan", async () => {
    const ws = await workspaceWith({ providerSubscriptionId: "sub_current" });
    expect(await deliver("subscription.cancelled", { id: "sub_abandoned", plan_id: "plan_growth_m", notes: { workspace_id: ws.id, plan_id: "growth" } })).toMatchObject({ ignored: true });
    expect(await subOf(ws.id)).toMatchObject({ providerSubscriptionId: "sub_current", status: "active" });
  });

  it("ignores an abandoned checkout's events while the workspace is still on its trial", async () => {
    const ws = await workspaceWith({ provider: "none", status: "trialing" });
    expect(await deliver("subscription.cancelled", { id: "sub_never_paid", notes: { workspace_id: ws.id, plan_id: "growth" } })).toMatchObject({ ignored: true });
    expect(await subOf(ws.id)).toMatchObject({ provider: "none", status: "trialing" });
    // Its first payment makes it the workspace's subscription.
    await deliver("subscription.activated", { id: "sub_paid", plan_id: "plan_growth_a", notes: { workspace_id: ws.id, plan_id: "growth" } });
    expect(await subOf(ws.id)).toMatchObject({ provider: "razorpay", providerSubscriptionId: "sub_paid", status: "active", interval: "annual" });
    expect(cancelCalls()).toHaveLength(0);
  });

  it("lets a new subscription replace one whose payments failed, and ends the old one", async () => {
    const ws = await workspaceWith({ providerSubscriptionId: "sub_failed", status: "past_due" });
    await deliver("subscription.activated", { id: "sub_fresh", plan_id: "plan_growth_m", notes: { workspace_id: ws.id, plan_id: "growth" } });
    expect(await subOf(ws.id)).toMatchObject({ providerSubscriptionId: "sub_fresh", status: "active", graceUntil: null });
    expect(cancelCalls().map((c) => c.path)).toEqual(["/subscriptions/sub_failed/cancel"]);
    expect(cancelCalls()[0]!.body).toEqual({ cancel_at_cycle_end: 0 });
    // A late event from the old one changes nothing.
    expect(await deliver("subscription.halted", { id: "sub_failed", notes: { workspace_id: ws.id, plan_id: "growth" } })).toMatchObject({ ignored: true });
    expect(await subOf(ws.id)).toMatchObject({ providerSubscriptionId: "sub_fresh", status: "active" });
  });

  it("ends a second subscription paid while the plan is active, keeps the first, and tells the owner", async () => {
    const ws = await workspaceWith({ providerSubscriptionId: "sub_first" });
    const errors = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    expect(await deliver("subscription.activated", { id: "sub_second", plan_id: "plan_agency_m", notes: { workspace_id: ws.id, plan_id: "agency" } })).toMatchObject({ ignored: true });
    expect(await subOf(ws.id)).toMatchObject({ providerSubscriptionId: "sub_first", planId: "growth", status: "active" });
    expect(cancelCalls().map((c) => c.path)).toEqual(["/subscriptions/sub_second/cancel"]);
    const notice = await db.notification.findFirst({ where: { workspaceId: ws.id, title: "A second subscription was cancelled" } });
    expect(notice).not.toBeNull();
    errors.mockRestore();
  });

  it("ends a subscription paid for a workspace that no longer exists", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    expect(await deliver("subscription.charged", { id: "sub_orphan", plan_id: "plan_growth_m", notes: { workspace_id: "deleted-workspace", plan_id: "growth" } })).toMatchObject({ ignored: true });
    expect(cancelCalls().map((c) => c.path)).toEqual(["/subscriptions/sub_orphan/cancel"]);
  });

  it("logs an error to follow up on when the extra subscription can't be ended", async () => {
    const ws = await workspaceWith({ providerSubscriptionId: "sub_first_b" });
    rzp.fail = true;
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    expect(await deliver("subscription.activated", { id: "sub_second_b", notes: { workspace_id: ws.id, plan_id: "growth" } })).toMatchObject({ ok: true });
    expect(errors.mock.calls.map((c) => String(c[0])).join("\n")).toContain("couldn't end subscription sub_second_b");
  });
});

describe("checkout", () => {
  it("won't start a second subscription while the current plan is set to end", async () => {
    await workspaceWith({ providerSubscriptionId: "sub_ending", cancelAtPeriodEnd: true });
    const res = await startCheckout({ planId: "agency", interval: "monthly" });
    expect(res).toMatchObject({ ok: false, error: expect.stringMatching(/set to end on .* Choose a new plan after that date/) });
    expect(rzp.calls).toHaveLength(0);
  });
});

describe("deleting a workspace", () => {
  it("ends its paid subscription at Razorpay at once, then deletes it", async () => {
    const ws = await workspaceWith({ providerSubscriptionId: "sub_delete" });
    expect(await deleteWorkspace({ confirmName: ws.name })).toMatchObject({ ok: true });
    expect(cancelCalls().map((c) => [c.path, c.body])).toEqual([["/subscriptions/sub_delete/cancel", { cancel_at_cycle_end: 0 }]]);
    expect(await db.workspace.findUnique({ where: { id: ws.id } })).toBeNull();
  });

  it("deletes it when Razorpay says the subscription had already ended", async () => {
    const ws = await workspaceWith({ providerSubscriptionId: "sub_gone" });
    rzp.status.set("sub_gone", "cancelled");
    expect(await deleteWorkspace({ confirmName: ws.name })).toMatchObject({ ok: true });
    expect(await db.workspace.findUnique({ where: { id: ws.id } })).toBeNull();
  });

  it("deletes nothing when Razorpay can't confirm the cancellation", async () => {
    const ws = await workspaceWith({ providerSubscriptionId: "sub_stuck" });
    rzp.fail = true;
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const res = await deleteWorkspace({ confirmName: ws.name });
    expect(res).toMatchObject({ ok: false, error: expect.stringMatching(/couldn't cancel this workspace's subscription with Razorpay, so nothing was deleted/) });
    expect(await db.workspace.findUnique({ where: { id: ws.id } })).not.toBeNull();
  });

  it("calls Razorpay only for a live Razorpay subscription", async () => {
    for (const sub of [null, { provider: "none", status: "trialing" }, { providerSubscriptionId: "sub_over", status: "canceled" }]) {
      const ws = await workspaceWith(sub);
      expect(await deleteWorkspace({ confirmName: ws.name })).toMatchObject({ ok: true });
    }
    expect(rzp.calls).toHaveLength(0);
  });
});
