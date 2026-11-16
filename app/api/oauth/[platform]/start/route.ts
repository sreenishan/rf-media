import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getWorkspaceContext } from "@/lib/workspace";
import { buildAuthorizeUrl, integrationStatus, newCodeVerifier, usesPkce } from "@/lib/integrations/oauth";
import { randomToken } from "@/lib/crypto";
import { platformSchema } from "@/lib/validation";
import { env } from "@/lib/env";

export async function GET(_req: Request, { params }: { params: Promise<{ platform: string }> }) {
  const { platform: raw } = await params;
  const parsed = platformSchema.safeParse(raw);
  const back = (q: string) => NextResponse.redirect(new URL(`/app/accounts?${q}`, env.APP_URL));
  if (!parsed.success) return back("error=unsupported");
  const ctx = await getWorkspaceContext();
  if (!ctx || !ctx.can("accounts.manage")) return back("error=forbidden");
  if (!integrationStatus(parsed.data).oauthConfigured) return back("error=not_configured");
  // CSRF protection: random state bound to this browser and workspace, verified on callback.
  const state = randomToken(24);
  // PKCE (X): the verifier stays in this httpOnly cookie; only its SHA-256 challenge goes to the provider.
  const codeVerifier = usesPkce(parsed.data) ? newCodeVerifier() : undefined;
  (await cookies()).set("rf_oauth", JSON.stringify({ state, platform: parsed.data, workspaceId: ctx.workspace.id, ...(codeVerifier && { codeVerifier }) }), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/api/oauth",
    maxAge: 600,
  });
  return NextResponse.redirect(buildAuthorizeUrl(parsed.data, state, codeVerifier));
}
