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
  LogOut,
} from "lucide-react";
import { clearToken, getToken, redirectToLogin } from "@/lib/api";

const LINKS = [
  { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
  { href: "/customers", label: "Customers", icon: Users },
  { href: "/products", label: "Products", icon: Package },
  { href: "/inventory", label: "Inventory", icon: Boxes },
  { href: "/orders", label: "Orders", icon: ShoppingBag },
  { href: "/categories", label: "Categories", icon: Tags },
  { href: "/collections", label: "Collections", icon: Layers },
  { href: "/payment-settings", label: "Payment offers", icon: CreditCard },
  { href: "/discounts", label: "Discounts & Coupons", icon: TicketPercent },
  { href: "/partners", label: "Partners", icon: Handshake },
];

export default function AdminShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [authorized, setAuthorized] = useState(false);

  useEffect(() => {
    if (!getToken()) {
      redirectToLogin();
      return;
    }
    setAuthorized(true);
  }, [pathname]);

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

  return (
    <div className="admin-shell">
      <aside className="admin-sidebar">
        <div className="mb-8 px-2">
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

        <nav className="space-y-1">
          {LINKS.map((link) => {
            const active = pathname.startsWith(link.href);
            const Icon = link.icon;
            return (
              <Link
                key={link.href}
                href={link.href}
                className="flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm transition"
                style={{
                  background: active ? "rgba(212,168,75,0.16)" : "transparent",
                  color: active ? "#f3e6c4" : "rgba(245,242,234,0.78)",
                }}
              >
                <Icon size={18} />
                {link.label}
              </Link>
            );
          })}
        </nav>

        <button
          onClick={logout}
          className="mt-10 flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm opacity-70 hover:opacity-100"
        >
          <LogOut size={18} />
          Sign out
        </button>
      </aside>

      <main className="admin-main">{children}</main>
    </div>
  );
}
