/**
 * Development seed: a demo owner, workspace, brand profile, demo accounts with sample metrics,
 * and a few posts across statuses. Refuses to run when APP_ENV=production.
 *
 * Test login (local development only):
 *   email:    demo@rfmedia.test
 *   password: DemoLocal2026
 */
import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";

const db = new PrismaClient();

const PILLARS = [
  { name: "Education", description: "Practical tips and answers to common customer questions.", objective: "awareness", color: "#4f46e5" },
  { name: "Product & services", description: "What you offer, who it's for and how it works.", objective: "leads", color: "#0284c7" },
  { name: "Customer proof", description: "Real reviews and stories — only with permission.", objective: "sales", color: "#16a34a" },
  { name: "Behind the scenes", description: "Your team, process and values.", objective: "engagement", color: "#d97706" },
  { name: "Offers", description: "Promotions and launches.", objective: "sales", color: "#dc2626" },
];

function rng(seed: number) {
  return () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296);
}

async function main() {
  if (process.env.APP_ENV === "production") throw new Error("Refusing to seed demo data in production.");
  const email = "demo@rfmedia.test";
  const existing = await db.user.findUnique({ where: { email } });
  if (existing) {
    console.log(`Seed already applied (${email}).`);
    return;
  }
  const user = await db.user.create({ data: { email, name: "Asha Demo", passwordHash: await bcrypt.hash("DemoLocal2026", 12), emailVerifiedAt: new Date() } });
  const now = new Date();
  const ws = await db.workspace.create({ data: { name: "Bloom Café (demo)", ownerUserId: user.id, timezone: "Asia/Kolkata", onboardingCompletedAt: now } });
  await db.workspaceMember.create({ data: { workspaceId: ws.id, userId: user.id, role: "owner" } });
  await db.subscription.create({ data: { workspaceId: ws.id, planId: "agency", status: "trialing", currentPeriodStart: now, currentPeriodEnd: new Date(now.getTime() + 14 * 86400_000) } });
  await db.brandProfile.create({
    data: {
      workspaceId: ws.id,
      businessName: "Bloom Café",
      category: "Restaurant / café",
      website: "https://bloomcafe.example",
      location: "Chennai",
      audienceDescription: "Young professionals and families in Chennai looking for a relaxed weekend brunch.",
      goals: JSON.stringify(["engagement", "leads"]),
      tone: "friendly",
      languages: JSON.stringify(["English", "Tamil"]),
      productsServices: JSON.stringify(["Weekend brunch", "Specialty coffee", "Vegan bowls"]),
      ctaPreferences: JSON.stringify(["Reserve a table on WhatsApp"]),
      avoidTerms: JSON.stringify(["cheap", "guaranteed"]),
    },
  });
  const pillars = await Promise.all(PILLARS.map((p) => db.contentPillar.create({ data: { ...p, workspaceId: ws.id } })));

  const rand = rng(42);
  for (const [platform, followers] of [["instagram", 4200], ["linkedin", 1300]] as const) {
    const acc = await db.socialAccount.create({
      data: { workspaceId: ws.id, platform, platformAccountId: `demo-${platform}`, username: platform === "instagram" ? "bloom.cafe" : "bloom-cafe", displayName: "Bloom Café (demo)", isDemo: true, lastSyncAt: now, timezone: "Asia/Kolkata" },
    });
    let f = followers;
    for (let d = 90; d >= 1; d--) {
      const date = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - d));
      f += Math.round((rand() - 0.3) * 12);
      const reach = Math.round(f * (0.2 + rand() * 0.2));
      await db.accountMetricDaily.create({ data: { workspaceId: ws.id, socialAccountId: acc.id, date, followers: f, reach, impressions: Math.round(reach * 1.4), linkClicks: Math.round(reach * 0.005), source: "demo" } });
    }
    for (let i = 0; i < 40; i++) {
      const hour = [10, 12, 13, 18, 19, 20][Math.floor(rand() * 6)]!;
      const publishedAt = new Date(now.getTime() - (Math.floor(rand() * 88) + 1) * 86400_000);
      publishedAt.setUTCHours(hour - 5, 30, 0, 0);
      const boost = hour >= 18 ? 1.4 : 1;
      const reach = Math.round(f * 0.25 * boost * (0.6 + rand() * 0.8));
      const likes = Math.round(reach * (0.04 + rand() * 0.03));
      await db.platformPost.create({
        data: {
          workspaceId: ws.id,
          socialAccountId: acc.id,
          contentPillarId: pillars[i % pillars.length]!.id,
          platformPostId: `seed-${platform}-${i}`,
          format: platform === "instagram" ? (["post", "reel", "carousel"] as const)[i % 3] : "post",
          caption: ["Brunch menu sneak peek", "Meet our barista", "3 ways to enjoy cold brew", "Weekend special", "How we source our beans"][i % 5]!,
          publishedAt,
          reach,
          impressions: Math.round(reach * 1.4),
          likes,
          comments: Math.round(likes * 0.08),
          shares: Math.round(likes * 0.04),
          saves: Math.round(likes * 0.06),
          linkClicks: Math.round(reach * 0.004),
          source: "demo",
        },
      });
    }
  }
  console.log(`Seeded demo workspace. Sign in with ${email} (local only).`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => db.$disconnect());
