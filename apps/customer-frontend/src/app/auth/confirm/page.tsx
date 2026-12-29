"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { applySession } from "@/lib/api";

/** Handles older Supabase redirects that put tokens in the URL hash. */
export default function AuthConfirmPage() {
  const router = useRouter();
  const [message, setMessage] = useState("Confirming your email…");

  useEffect(() => {
    async function run() {
      const supabase = createClient();
      const hash = typeof window !== "undefined" ? window.location.hash : "";
      const params = new URLSearchParams(hash.replace(/^#/, ""));
      const access_token = params.get("access_token");
      const refresh_token = params.get("refresh_token");

      if (access_token && refresh_token) {
        try {
          await applySession({ access_token, refresh_token });
          setMessage("Email confirmed. Redirecting…");
          router.replace("/account");
          return;
        } catch {
          setMessage("Could not complete confirmation. Please sign in.");
          router.replace("/login?confirmed=1");
          return;
        }
      }

      const { data } = await supabase.auth.getSession();
      if (data.session) {
        await applySession({
          access_token: data.session.access_token,
          refresh_token: data.session.refresh_token,
        });
        router.replace("/account");
        return;
      }

      setMessage("Email confirmed. You can sign in now.");
      router.replace("/login?confirmed=1");
    }

    run().catch(() => {
      setMessage("Confirmation failed. Try signing in.");
      router.replace("/login");
    });
  }, [router]);

  return (
    <div className="min-h-[50vh] flex items-center justify-center text-charcoal-600 text-sm">
      {message}
    </div>
  );
}
