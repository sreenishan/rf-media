/**
 * Development seed: a local login with a workspace, brand profile and content pillars, and no sample
 * accounts or metrics (connect a real account to see data). Refuses to run when APP_ENV=production.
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

async function main() {
  if (process.env.APP_ENV === "production") throw new Error("Refusing to seed in production.");
  const email = "demo@rfmedia.test";
  const existing = await db.user.findUnique({ where: { email } });
  if (existing) {
    console.log(`Seed already applied (${email}).`);
    return;
  }
  const user = await db.user.create({ data: { email, name: "Asha", passwordHash: await bcrypt.hash("DemoLocal2026", 12), emailVerifiedAt: new Date() } });
  const now = new Date();
  const ws = await db.workspace.create({ data: { name: "Bloom Café", ownerUserId: user.id, timezone: "Asia/Kolkata", onboardingCompletedAt: now } });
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
  await Promise.all(PILLARS.map((p) => db.contentPillar.create({ data: { ...p, workspaceId: ws.id } })));

  console.log(`Seeded a local workspace. Sign in with ${email} (local only).`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => db.$disconnect());
