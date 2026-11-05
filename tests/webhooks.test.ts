import { beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { encryptSecret } from "@/lib/crypto";
import { isPrivateAddress, leadPayload, signPayload, verifySignature, webhookUrlProblem } from "@/lib/webhooks";
import { deliverWebhook, emitLeadEvent, WebhookError } from "@/lib/webhooks-send";

describe("webhook signatures", () => {
  const body = JSON.stringify({ hello: "world" });
  const now = 1_793_900_000;

  it("signs so a receiver can verify, and rejects tampering, wrong secrets and old timestamps", () => {
    const header = signPayload("whsec_abc", body, now);
    expect(header).toMatch(/^t=1793900000,v1=[0-9a-f]{64}$/);
    expect(verifySignature("whsec_abc", body, header, now + 10)).toBe(true);
    expect(verifySignature("whsec_abc", body + " ", header, now)).toBe(false);
    expect(verifySignature("whsec_other", body, header, now)).toBe(false);
    expect(verifySignature("whsec_abc", body, header, now + 301)).toBe(false);
    expect(verifySignature("whsec_abc", body, "garbage", now)).toBe(false);
  });
});

describe("webhook URL safety", () => {
  it("accepts public https URLs", () => {
    expect(webhookUrlProblem("https://hooks.zapier.com/hooks/catch/123/abc/")).toBeNull();
    expect(webhookUrlProblem("https://hook.eu1.make.com/xyz")).toBeNull();
  });

  it("refuses http, credentials, odd ports and internal hosts", () => {
    expect(webhookUrlProblem("http://hooks.zapier.com/x")).toMatch(/https/);
    expect(webhookUrlProblem("https://user:pw@example.com/")).toMatch(/password/);
    expect(webhookUrlProblem("https://example.com:8443/")).toMatch(/port/);
    for (const u of ["https://localhost/x", "https://api.local/x", "https://intranet/x", "https://127.0.0.1/x", "https://169.254.169.254/latest", "https://10.0.0.5/", "https://192.168.1.1/", "https://[::1]/"]) {
      expect(webhookUrlProblem(u), u).toMatch(/reachable/);
    }
    expect(webhookUrlProblem("not a url")).toMatch(/https/);
  });

  it("knows private, loopback, metadata and CGNAT addresses", () => {
    for (const ip of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.0.10", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "fd00::1", "fe80::1", "::ffff:10.0.0.1"]) {
      expect(isPrivateAddress(ip), ip).toBe(true);
    }
    for (const ip of ["8.8.8.8", "172.32.0.1", "100.128.0.1", "2606:4700:4700::1111"]) {
      expect(isPrivateAddress(ip), ip).toBe(false);
    }
  });
});

describe("webhook payload", () => {
  it("sends flat, CRM-friendly lead fields", () => {
    const at = new Date("2026-11-05T10:00:00Z");
    const p = leadPayload("lead.created", "d1", { id: "w1", name: "Sunrise Bakery" }, {
      id: "l1", name: "Asha", contact: "asha@example.com", source: "instagram", status: "new", valueAmount: 1500, currency: "INR", notes: "",
      createdAt: at, updatedAt: at, campaign: { id: "c1", name: "Diwali" }, trackedLink: null,
    }, at);
    expect(p).toMatchObject({ id: "d1", event: "lead.created", workspace: { name: "Sunrise Bakery" } });
    expect(p.data.lead).toMatchObject({ name: "Asha", value: 1500, currency: "INR", campaign_name: "Diwali", tracked_link_id: null, created_at: "2026-11-05T10:00:00.000Z" });
  });
});

describe("webhook queueing and delivery (database)", () => {
  let workspaceId: string;
  let leadId: string;
  let subscribedId: string;
  let privateId: string;

  beforeAll(async () => {
    const stamp = Date.now();
    const owner = await db.user.create({ data: { email: `wh-${stamp}@webhooks.test`, name: "Owner", passwordHash: "x", emailVerifiedAt: new Date() } });
    const ws = await db.workspace.create({ data: { name: "Webhook Bakery", ownerUserId: owner.id } });
    workspaceId = ws.id;
    const now = new Date();
    await db.subscription.create({ data: { workspaceId, planId: "agency", status: "active", currentPeriodStart: now, currentPeriodEnd: new Date(now.getTime() + 30 * 86400_000) } });
    const secretEncrypted = encryptSecret("whsec_test");
    subscribedId = (await db.webhookEndpoint.create({ data: { workspaceId, url: "https://hooks.example.com/a", secretEncrypted, events: '["lead.created"]', createdById: owner.id } })).id;
    await db.webhookEndpoint.create({ data: { workspaceId, url: "https://hooks.example.com/b", secretEncrypted, events: '["lead.deleted"]', createdById: owner.id } });
    await db.webhookEndpoint.create({ data: { workspaceId, url: "https://hooks.example.com/c", secretEncrypted, events: '["lead.created"]', active: false, createdById: owner.id } });
    // Stored without the save-time check, as if it had been edited directly: delivery must still refuse it.
    privateId = (await db.webhookEndpoint.create({ data: { workspaceId, url: "https://127.0.0.1/hook", secretEncrypted, events: "[]", createdById: owner.id } })).id;
    leadId = (await db.lead.create({ data: { workspaceId, name: "Asha", source: "instagram" } })).id;
  });

  it("queues one delivery per active endpoint subscribed to the event", async () => {
    await emitLeadEvent(workspaceId, "lead.created", leadId);
    const deliveries = await db.webhookDelivery.findMany({ where: { workspaceId } });
    expect(deliveries.map((d) => d.endpointId)).toEqual([subscribedId]);
    const body = JSON.parse(deliveries[0]!.payload);
    expect(body.event).toBe("lead.created");
    expect(body.data.lead.name).toBe("Asha");
    expect(await db.job.count({ where: { idempotencyKey: `webhook:${deliveries[0]!.id}` } })).toBe(1);
  });

  it("refuses to deliver to a private address, without retrying", async () => {
    const d = await db.webhookDelivery.create({ data: { endpointId: privateId, workspaceId, event: "lead.created", payload: "{}" } });
    const err = await deliverWebhook(d.id).catch((e) => e);
    expect(err).toBeInstanceOf(WebhookError);
    expect((err as WebhookError).retryable).toBe(false);
    const after = await db.webhookDelivery.findUniqueOrThrow({ where: { id: d.id } });
    expect(after.status).toBe("dead");
    expect(after.lastError).toMatch(/reachable/);
  });
});
