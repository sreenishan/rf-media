import Link from "next/link";
import { LegalPage } from "@/components/marketing/legal-page";
import { PlatformIcon } from "@/components/domain";
import { platformList } from "@/lib/platforms";
import { BRAND } from "@/lib/brand";

export const metadata = { title: "Data disclosures" };

export default function DataDisclosuresPage() {
  const integrated = platformList.filter((p) => p.oauthProvider);
  const others = platformList.filter((p) => !p.oauthProvider).map((p) => p.name);
  return (
    <LegalPage title="Data disclosures" updated="11 November 2026">
      <p>
        This page explains, in plain language, what social media data {BRAND.name} accesses, how it's protected, and how you stay in control.
      </p>

      <h2>Official APIs only</h2>
      <p>
        We connect to social platforms exclusively through their official APIs using OAuth. We never ask for, see or store your social media
        passwords, and we don't scrape private data.
      </p>

      <h2>Permissions we request</h2>
      <p>When you connect an account, the platform shows you exactly what you're granting. We request the minimum needed:</p>
      {/* div/dl rows rather than p/li, so the .prose-legal paragraph and list styles don't apply. */}
      <div className="mt-3 space-y-3">
        {integrated.map((p) => (
          <div key={p.id} className="rounded-xl border border-border bg-surface p-4 shadow-[var(--shadow-card)]">
            <div className="flex items-center gap-2">
              <PlatformIcon platform={p.id} size="sm" />
              <span className="text-sm font-semibold text-fg">{p.name}</span>
            </div>
            <dl className="mt-2 divide-y divide-border">
              {p.scopes.map((s) => (
                <div key={s.scope} className="flex flex-col gap-1 py-2 sm:flex-row sm:items-baseline sm:justify-between sm:gap-4">
                  <dt className="text-sm text-fg-2">{s.reason}</dt>
                  <dd className="flex flex-wrap gap-1">
                    {s.scope.split(" ").map((id) => (
                      <code key={id} className="rounded-md bg-subtle px-1.5 py-0.5 font-mono text-xs text-muted">
                        {id}
                      </code>
                    ))}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        ))}
      </div>
      <p>
        {others.length > 0
          ? `${new Intl.ListFormat("en-GB", { type: "conjunction" }).format(others)} aren't connected through official APIs yet.`
          : "Other platforms are not yet connected through APIs."}{" "}
        Where publishing isn't supported, we use a reminder workflow and you post yourself.
      </p>

      <h2>What we store</h2>
      <ul>
        <li>Platform account identifiers, username and connection status.</li>
        <li>Access and refresh tokens, encrypted at rest with AES-256-GCM and never exposed to your browser.</li>
        <li>Post and account metrics you've authorised us to read, labelled with their source and the time they were fetched.</li>
      </ul>

      <h2 id="data-deletion">Disconnecting and deleting your data</h2>
      <p>
        Disconnecting an account deletes its stored tokens immediately, so {BRAND.name} can no longer use that connection. For LinkedIn, it also
        asks LinkedIn to withdraw the sign-in's access once no other connected account (such as a Company Page) still uses it. Instagram,
        Facebook and YouTube can only withdraw access for everything connected with the same login or business, in every workspace at once, so we
        leave that step to you (see <em>On the platform</em> below). To delete your data:
      </p>
      <ol>
        <li>
          <strong>One account:</strong> in the app, open Social accounts, open the account’s menu and choose <em>Remove and delete data</em>.
          Its imported posts and analytics are deleted with it.
        </li>
        <li>
          <strong>Everything:</strong> the workspace owner can delete the whole workspace from Settings, which deletes its accounts, content,
          media and analytics.
        </li>
        <li>
          <strong>On the platform:</strong> you can also remove {BRAND.name} there at any time. This ends its access for every account connected
          with that login or business. For Instagram, open Settings → Integrations → Connected apps in your business portfolio on{" "}
          <a href="https://business.facebook.com/">business.facebook.com</a> (or Facebook's Settings → Business integrations). For Facebook
          Pages, use Facebook's Settings → Business integrations. For YouTube, use{" "}
          <a href="https://myaccount.google.com/permissions">myaccount.google.com/permissions</a>.
        </li>
        <li>
          <strong>Can't sign in?</strong> Email <a href={`mailto:${BRAND.supportEmail}`}>{BRAND.supportEmail}</a> from the address on your
          account, or use the <Link href="/contact">contact form</Link> with the topic “Privacy &amp; data requests”. We confirm and complete
          deletion within 30 days.
        </li>
      </ol>

      <h2>AI and your content</h2>
      <p>
        Content you generate is sent to our AI provider only to produce your draft. We don't use your content to train third-party models
        unless you clearly opt in.
      </p>

      <h2>Competitor insights</h2>
      <p>
        Competitor benchmarks use only publicly available, permitted data. We never claim access to another account's private analytics or
        audience demographics, and results are timestamped.
      </p>

      <h2>Tracked links</h2>
      <p>
        Clicks on tracked links record the time, referring website and device type. We don't store IP addresses or set tracking cookies on your
        visitors.
      </p>

      <h2>India — DPDP Act</h2>
      <p>
        We aim to align with India's Digital Personal Data Protection Act, 2023, including purpose limitation, data minimisation and data-principal
        rights. Requirements and their rules continue to evolve; we recommend that businesses using {BRAND.name} review their own obligations with
        qualified counsel.
      </p>

      <h2>Questions</h2>
      <p>
        <Link href="/contact">Contact us</Link> or email <a href={`mailto:${BRAND.supportEmail}`}>{BRAND.supportEmail}</a>.
      </p>
    </LegalPage>
  );
}
