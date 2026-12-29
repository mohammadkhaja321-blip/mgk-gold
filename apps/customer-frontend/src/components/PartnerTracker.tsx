"use client";

import { useEffect } from "react";
import { customerApi } from "@/lib/api";

const SESSION_KEY = "mgk_partner_session";

export function getPartnerSessionId() {
  if (typeof window === "undefined") return undefined;
  return window.localStorage.getItem(SESSION_KEY) || undefined;
}

export default function PartnerTracker() {
  useEffect(() => {
    const referralCode = new URLSearchParams(window.location.search).get("ref");
    if (!referralCode) return;
    let sessionId = window.localStorage.getItem(SESSION_KEY);
    if (!sessionId) {
      sessionId = crypto.randomUUID();
      window.localStorage.setItem(SESSION_KEY, sessionId);
    }
    customerApi("/api/partners/track", {
      method: "POST",
      body: JSON.stringify({
        referralCode,
        sessionId,
        landingPage: `${window.location.pathname}${window.location.search}`,
        deviceType: window.innerWidth < 768 ? "mobile" : "desktop",
      }),
    }).catch(() => undefined);
  }, []);

  return null;
}