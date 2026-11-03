import Link from "next/link";
import { LegalPage } from "@/components/marketing/legal-page";
import { BRAND } from "@/lib/brand";

export const metadata = { title: "Terms of service" };

export default function TermsPage() {
  return (
    <LegalPage title="Terms of service" updated="3 November 2026">
      <p>
        These terms govern your use of {BRAND.name}. By creating an account you agree to them on behalf of yourself and any organisation you
        represent.
      </p>

      <h2>The service</h2>
      <p>
        {BRAND.name} helps you analyse, plan, create, schedule and measure social media content. Features that depend on third-party platforms are
        provided only to the extent those platforms' official APIs and policies allow, and may change when they do.
      </p>

      <h2>No guaranteed results</h2>
      <p>
        Recommendations, best-time estimates and AI-generated drafts are suggestions based on available data. We do not guarantee followers,
        reach, engagement, leads or sales.
      </p>

      <h2>Your responsibilities</h2>
      <ul>
        <li>Keep your login credentials secure and give team members only the access they need.</li>
        <li>Review AI-generated content before publishing. You are responsible for what you publish, including claims, testimonials and offers.</li>
        <li>Comply with each social platform's terms and with applicable advertising, consumer-protection and privacy laws.</li>
        <li>Upload only content you have the right to use.</li>
      </ul>

      <h2>Acceptable use</h2>
      <p>You may not use the service to:</p>
      <ul>
        <li>buy or simulate followers, likes or engagement, or run spam, mass-follow or other inauthentic activity;</li>
        <li>publish unlawful, deceptive or infringing content;</li>
        <li>attempt to access other workspaces' data or interfere with the service's security.</li>
      </ul>

      <h2>Plans and billing</h2>
      <p>
        Paid plans renew automatically until cancelled. Cancellation takes effect at the end of the current billing period. Prices exclude
        applicable taxes. If a payment fails, a short grace period applies before publishing features are paused. See <Link href="/pricing">pricing</Link>.
      </p>

      <h2>Your content</h2>
      <p>
        You own your content. You grant us a limited licence to host, process and transmit it solely to provide the service to you.
      </p>

      <h2>Termination</h2>
      <p>
        You can stop using the service at any time. We may suspend accounts that breach these terms. On termination you may export your data for a
        reasonable period before it is deleted.
      </p>

      <h2>Liability</h2>
      <p>
        The service is provided “as is”. To the extent permitted by law, our total liability is limited to the fees you paid in the 12 months
        before the claim.
      </p>

      <h2>Contact</h2>
      <p>
        Questions about these terms? Email <a href={`mailto:${BRAND.supportEmail}`}>{BRAND.supportEmail}</a> or use our{" "}
        <Link href="/contact">contact form</Link>.
      </p>
    </LegalPage>
  );
}
