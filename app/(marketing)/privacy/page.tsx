import Link from "next/link";
import { LegalPage } from "@/components/marketing/legal-page";
import { BRAND } from "@/lib/brand";

export const metadata = { title: "Privacy policy" };

export default function PrivacyPage() {
  return (
    <LegalPage title="Privacy policy" updated="3 November 2026">
      <p>
        This policy explains what personal data {BRAND.name} (“we”, “us”) collects when you use our website and app, why we collect it, and the
        choices you have.
      </p>

      <h2>Data we collect</h2>
      <ul>
        <li><strong>Account data:</strong> your name, email address and a securely hashed password.</li>
        <li><strong>Workspace data:</strong> your brand profile, content drafts, media you upload, campaigns, tracked links and leads you enter.</li>
        <li><strong>Connected account data:</strong> profile details, posts and analytics that you authorise us to read through official platform APIs. See <Link href="/data-disclosures">data disclosures</Link>.</li>
        <li><strong>Usage data:</strong> feature usage counts (for example AI generations) used for plan limits and billing.</li>
        <li><strong>Billing data:</strong> plan, invoices and payment status. Card details are handled by our payment provider and never stored by us.</li>
        <li><strong>Tracked-link clicks:</strong> time, referring website and device type only — no IP addresses or personal identifiers.</li>
      </ul>

      <h2>How we use data</h2>
      <ul>
        <li>To provide the service: analysis, content generation, scheduling, publishing and reporting.</li>
        <li>To secure accounts, prevent abuse and enforce plan limits.</li>
        <li>To send service emails such as verification, password resets, approvals and billing notices.</li>
      </ul>
      <p>We do not sell personal data. We do not use your content to train third-party AI models unless you explicitly opt in.</p>

      <h2>AI processing</h2>
      <p>
        When you use the AI studio, the request and relevant brand-profile context are sent to our AI provider to generate a draft. Providers are
        contractually restricted from using this data to train their models.
      </p>

      <h2>Sharing</h2>
      <p>
        We share data only with service providers who help us run the product (hosting, email, AI, payments), under contracts that require them to
        protect it, or when required by law.
      </p>

      <h2>Retention and deletion</h2>
      <p>
        We keep workspace data while your account is active. You can disconnect social accounts at any time, which deletes stored access tokens.
        Workspace owners can export data and delete a workspace from Settings. Deleted data is removed from active systems promptly and from backups
        within their rotation period.
      </p>

      <h2>Your rights</h2>
      <p>
        Depending on where you live, including under India's Digital Personal Data Protection Act, you may have rights to access, correct, erase
        or port your data, and to withdraw consent. <Link href="/contact">Contact us</Link> to exercise them.
      </p>

      <h2>Security</h2>
      <p>
        We use encryption in transit, encrypt platform access tokens at rest, hash passwords, and enforce workspace-level access controls.
      </p>

      <h2>Contact</h2>
      <p>
        Questions or requests: <a href={`mailto:${BRAND.supportEmail}`}>{BRAND.supportEmail}</a> or our <Link href="/contact">contact form</Link>.
      </p>
    </LegalPage>
  );
}
