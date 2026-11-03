import { CheckCircle2, XCircle } from "lucide-react";
import { ButtonLink } from "@/components/ui/button";
import { verifyEmailToken } from "../actions";

export const metadata = { title: "Verify email" };

export default async function VerifyEmailPage({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token } = await searchParams;
  const ok = token ? await verifyEmailToken(token) : false;
  return (
    <div className="text-center">
      <div
        className={`mx-auto mb-4 flex size-11 items-center justify-center rounded-xl ${ok ? "bg-success-soft text-success" : "bg-danger-soft text-danger"}`}
      >
        {ok ? <CheckCircle2 className="size-5" /> : <XCircle className="size-5" />}
      </div>
      <h1 className="text-xl font-semibold">{ok ? "Email verified" : "This link didn't work"}</h1>
      <p className="mx-auto mt-2 max-w-sm text-sm text-pretty text-muted">
        {ok
          ? "Thanks for confirming your email address."
          : "The verification link is invalid, already used, or expired. You can request a new one from the banner inside the app."}
      </p>
      <ButtonLink href="/app" size="lg" className="mt-6 w-full">
        Continue to app
      </ButtonLink>
    </div>
  );
}
