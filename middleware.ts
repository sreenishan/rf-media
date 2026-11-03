import { NextResponse, type NextRequest } from "next/server";

// Cheap cookie presence check for protected areas. Real session validation and
// workspace authorization happen server-side in lib/workspace.ts on every request.
export function middleware(req: NextRequest) {
  if (!req.cookies.get("rf_session")) {
    const url = req.nextUrl.clone();
    url.pathname = "/sign-in";
    url.search = `?next=${encodeURIComponent(req.nextUrl.pathname + req.nextUrl.search)}`;
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

export const config = { matcher: ["/app/:path*", "/onboarding/:path*"] };
