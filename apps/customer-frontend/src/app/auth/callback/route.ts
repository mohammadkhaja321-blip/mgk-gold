import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

export async function GET(request: Request) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get("code");
  const next = searchParams.get("next") || "/account";
  const safeNext = next.startsWith("/") ? next : "/account";

  if (code) {
    const supabase = await createClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) {
      return NextResponse.redirect(`${origin}${safeNext}`);
    }
  }

  // Hash-based redirects from older Supabase links land on the client;
  // send them to a small client page that can read the hash if needed.
  return NextResponse.redirect(
    `${origin}/login?confirmed=1&error=${encodeURIComponent(
      code ? "Could not confirm email. Try signing in or resend the link." : "Missing confirmation code."
    )}`
  );
}
