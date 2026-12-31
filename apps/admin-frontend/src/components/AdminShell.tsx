"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  LayoutDashboard,
  Package,
  Boxes,
  ShoppingBag,
  Tags,
  Layers,
  Users,
  CreditCard,
  Handshake,
  TicketPercent,
  Truck,
  Search,
  MessageCircle,
  ShieldCheck,
  LogOut,
  Menu,
  X,
} from "lucide-react";
import { clearToken, getToken, redirectToLogin } from "@/lib/api";

const LINKS = [
  { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
  { href: "/customers", label: "Customers", icon: Users },
  { href: "/products", label: "Products", icon: Package },
  { href: "/inventory", label: "Inventory", icon: Boxes },
  { href: "/orders", label: "Orders", icon: ShoppingBag },
  { href: "/shipping", label: "Shipping & Logistics", icon: Truck },
  { href: "/categories", label: "Categories", icon: Tags },
  { href: "/collections", label: "Collections", icon: Layers },
  { href: "/search", label: "Search & Aliases", icon: Search },
  { href: "/payment-settings", label: "Payment offers", icon: CreditCard },
  { href: "/discounts", label: "Discounts & Coupons", icon: TicketPercent },
  { href: "/partners", label: "Partners", icon: Handshake },
  { href: "/whatsapp", label: "WhatsApp", icon: MessageCircle },
  { href: "/privacy-policy", label: "Privacy Policy", icon: ShieldCheck },
];

export default function AdminShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [authorized, setAuthorized] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    if (!getToken()) {
      redirectToLogin();
      return;
    }
    setAuthorized(true);
  }, [pathname]);

  useEffect(() => {
    setMenuOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!menuOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuOpen(false);
    };
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [menuOpen]);

  function logout() {
    clearToken();
    router.push("/login");
  }

  if (!authorized) {
    return (
      <div className="min-h-screen flex items-center justify-center text-sm opacity-60">
        Checking session…
      </div>
    );
  }

  const activeLink = LINKS.find((link) => pathname.startsWith(link.href));

  return (
    <div className="admin-shell">
      {/* Mobile sticky top bar */}
      <header className="admin-mobile-bar">
        <button
          type="button"
          aria-label="Open navigation menu"
          aria-expanded={menuOpen}
          onClick={() => setMenuOpen(true)}
          className="inline-flex items-center justify-center w-10 h-10 rounded-xl border border-white/15 bg-white/5 text-[#f5f2ea] shrink-0"
        >
          <Menu size={20} />
        </button>

        <Link
          href="/dashboard"
          className="min-w-0 flex-1 text-center leading-tight"
        >
          <div
            className="text-lg font-bold tracking-tight truncate"
            style={{ fontFamily: "var(--font-display)" }}
          >
            MGK <span style={{ color: "#d4a84b" }}>Admin</span>
          </div>
          {activeLink && (
            <div className="text-[11px] opacity-65 truncate">
              {activeLink.label}
            </div>
          )}
        </Link>

        <button
          type="button"
          aria-label="Sign out"
          onClick={logout}
          className="inline-flex items-center justify-center w-10 h-10 rounded-xl border border-white/15 bg-white/5 text-[#f5f2ea] opacity-80 shrink-0"
        >
          <LogOut size={18} />
        </button>
      </header>

      {/* Mobile backdrop overlay */}
      <div
        className={`admin-drawer-backdrop ${menuOpen ? "open" : ""}`}
        aria-hidden="true"
        onClick={() => setMenuOpen(false)}
      />

      {/* Sidebar (desktop sticky / mobile slide-out drawer) */}
      <aside
        className={`admin-sidebar ${menuOpen ? "open" : ""}`}
        aria-label="Admin navigation"
      >
        <div className="mb-6 px-2 flex items-start justify-between gap-2">
          <div>
            <div
              className="text-2xl font-bold tracking-tight"
              style={{ fontFamily: "var(--font-display)" }}
            >
              MGK <span style={{ color: "#d4a84b" }}>Admin</span>
            </div>
            <p className="text-xs mt-1 opacity-60 tracking-[0.18em] uppercase">
              Gold Covering
            </p>
          </div>
          <button
            type="button"
            aria-label="Close navigation menu"
            onClick={() => setMenuOpen(false)}
            className="admin-drawer-close"
          >
            <X size={18} />
          </button>
        </div>

        <nav className="space-y-1 flex-1">
          {LINKS.map((link) => {
            const active = pathname.startsWith(link.href);
            const Icon = link.icon;
            return (
              <Link
                key={link.href}
                href={link.href}
                onClick={() => setMenuOpen(false)}
                className="flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm transition"
                style={{
                  background: active ? "rgba(212,168,75,0.16)" : "transparent",
                  color: active ? "#f3e6c4" : "rgba(245,242,234,0.78)",
                }}
              >
                <Icon size={18} className="shrink-0" />
                <span className="truncate">{link.label}</span>
              </Link>
            );
          })}
        </nav>

        <button
          type="button"
          onClick={logout}
          className="mt-6 flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm opacity-75 hover:opacity-100 border border-white/10"
        >
          <LogOut size={18} className="shrink-0" />
          Sign out
        </button>
      </aside>

      <main className="admin-main">{children}</main>
    </div>
  );
}
