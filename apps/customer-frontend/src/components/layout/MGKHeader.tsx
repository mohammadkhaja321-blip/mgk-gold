"use client";

import { useState, useEffect, useRef, type KeyboardEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Search, ShoppingBag, Heart, User, Menu, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { getToken } from "@/lib/api";
import { CART_CHANGED_EVENT, fetchCartCount, getCachedCartCount } from "@/lib/commerce-client";
import VoiceSearchButton from "@/components/shop/VoiceSearchButton";

const NAV_LINKS = [
  { label: "Home", href: "/" },
  { label: "Shop", href: "/shop" },
  { label: "Categories", href: "/categories" },
  { label: "Collections", href: "/collections" },
  { label: "About Us", href: "/about" },
  { label: "Contact", href: "/contact" },
];

export default function MGKHeader() {
  const router = useRouter();
  const [isScrolled, setIsScrolled] = useState(false);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [isMobileSearchOpen, setIsMobileSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [cartCount, setCartCount] = useState(0);
  const [loggedIn, setLoggedIn] = useState(false);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const drawerRef = useRef<HTMLElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const syncSearchQuery = () => {
      setSearchQuery(new URLSearchParams(window.location.search).get("search") || "");
    };

    syncSearchQuery();
    window.addEventListener("popstate", syncSearchQuery);
    return () => window.removeEventListener("popstate", syncSearchQuery);
  }, []);

  useEffect(() => {
    const handleScroll = () => setIsScrolled(window.scrollY > 20);
    window.addEventListener("scroll", handleScroll, { passive: true });
    return () => window.removeEventListener("scroll", handleScroll);
  }, []);

  useEffect(() => {
    const refreshFromCache = () => {
      setLoggedIn(Boolean(getToken()));
      const cached = getCachedCartCount();
      if (cached !== null) {
        setCartCount(cached);
        return;
      }
      fetchCartCount().then((count) => {
        if (count !== null) setCartCount(count);
      });
    };
    const refreshFromServer = () => {
      setLoggedIn(Boolean(getToken()));
      const cached = getCachedCartCount();
      if (cached !== null) setCartCount(cached);
      fetchCartCount({ force: true }).then((count) => {
        if (count !== null) setCartCount(count);
      });
    };
    refreshFromServer();
    window.addEventListener(CART_CHANGED_EVENT, refreshFromCache);
    window.addEventListener("focus", refreshFromServer);
    return () => {
      window.removeEventListener(CART_CHANGED_EVENT, refreshFromCache);
      window.removeEventListener("focus", refreshFromServer);
    };
  }, []);

  useEffect(() => {
    if (!isMobileMenuOpen) return;

    const previousOverflow = document.body.style.overflow;
    const menuButton = menuButtonRef.current;
    document.body.style.overflow = "hidden";
    closeButtonRef.current?.focus();

    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        setIsMobileMenuOpen(false);
        return;
      }

      if (event.key !== "Tab" || !drawerRef.current) return;
      const focusable = drawerRef.current.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input:not([disabled])'
      );
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (!first || !last) return;

      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", handleKeyDown);
      menuButton?.focus();
    };
  }, [isMobileMenuOpen]);

  const closeMenu = () => setIsMobileMenuOpen(false);
  const handleDrawerKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === "Escape") closeMenu();
  };
  const accountHref = loggedIn ? "/account" : "/login";

  const Logo = (
    <span className="mgk-brand-mark" aria-label="MGK Gold Covering">
      <span className="mgk-brand-name">MGK</span>
      <span className="mgk-brand-caption">Gold Covering</span>
    </span>
  );

  return (
    <header className={cn("mgk-site-header", isScrolled && "is-scrolled")}>
      <div className="mgk-container">
        <div className="mgk-desktop-header">
          <Link href="/" className="mgk-header-logo" aria-label="MGK Gold Covering home">
            {Logo}
          </Link>
          <nav className="mgk-desktop-nav" aria-label="Main navigation">
            {NAV_LINKS.map((link) => (
              <Link key={link.href} href={link.href}>{link.label}</Link>
            ))}
          </nav>
          <div className="mgk-desktop-actions">
            <form className="mgk-desktop-search" action="/shop" role="search">
              <Search aria-hidden="true" />
              <input
                type="search"
                name="search"
                placeholder="Search jewellery..."
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                aria-label="Search jewellery"
              />
              <VoiceSearchButton
                className="absolute right-1.5 top-1/2 -translate-y-1/2"
                label="Search jewellery by voice"
                onTranscript={(transcript) => {
                  setSearchQuery(transcript);
                  router.push(`/shop?search=${encodeURIComponent(transcript)}`);
                }}
              />
            </form>
            <Link href={accountHref} className="mgk-header-icon" aria-label="Account"><User aria-hidden="true" /></Link>
            <Link href="/wishlist" className="mgk-header-icon" aria-label="Wishlist"><Heart aria-hidden="true" /></Link>
            <Link
              href="/cart"
              className="mgk-header-icon"
              aria-label={`Shopping cart${cartCount ? `, ${cartCount} items` : ""}`}
            >
              <ShoppingBag aria-hidden="true" />
              {cartCount > 0 && <span className="mgk-cart-count" aria-hidden="true">{cartCount > 99 ? "99+" : cartCount}</span>}
            </Link>
          </div>
        </div>

        <div className="mgk-mobile-header">
          <button
            ref={menuButtonRef}
            type="button"
            className="mgk-header-icon mgk-mobile-icon"
            aria-label={isMobileMenuOpen ? "Close navigation menu" : "Open navigation menu"}
            aria-expanded={isMobileMenuOpen}
            aria-controls="mgk-mobile-drawer"
            onClick={() => setIsMobileMenuOpen((open) => !open)}
          >
            {isMobileMenuOpen ? <X aria-hidden="true" /> : <Menu aria-hidden="true" />}
          </button>
          <Link href="/" className="mgk-header-logo" aria-label="MGK Gold Covering home">
            {Logo}
          </Link>
          <div className="mgk-mobile-tools">
            <button
              type="button"
              className="mgk-header-icon mgk-mobile-icon"
              aria-label={isMobileSearchOpen ? "Close search" : "Open search"}
              aria-expanded={isMobileSearchOpen}
              aria-controls="mgk-mobile-search"
              onClick={() => setIsMobileSearchOpen((open) => !open)}
            >
              <Search aria-hidden="true" />
            </button>
            <Link
              href="/cart"
              className="mgk-header-icon mgk-mobile-icon"
              aria-label={`Shopping cart${cartCount ? `, ${cartCount} items` : ""}`}
            >
              <ShoppingBag aria-hidden="true" />
              {cartCount > 0 && <span className="mgk-cart-count" aria-hidden="true">{cartCount > 99 ? "99+" : cartCount}</span>}
            </Link>
          </div>
        </div>

        {isMobileSearchOpen && (
          <div className="mgk-mobile-search" id="mgk-mobile-search">
            <form className="mgk-mobile-search-form" action="/shop" role="search">
              <Search aria-hidden="true" />
              <input
                type="search"
                name="search"
                placeholder="Search jewellery..."
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                aria-label="Search jewellery"
              />
              <VoiceSearchButton
                label="Search jewellery by voice"
                onTranscript={(transcript) => {
                  setSearchQuery(transcript);
                  setIsMobileSearchOpen(false);
                  router.push(`/shop?search=${encodeURIComponent(transcript)}`);
                }}
              />
              <button type="submit">Search</button>
            </form>
          </div>
        )}
      </div>

      {isMobileMenuOpen && (
        <div className="mgk-drawer-backdrop" onClick={closeMenu}>
          <nav
            ref={drawerRef}
            id="mgk-mobile-drawer"
            className="mgk-mobile-drawer"
            aria-label="Mobile navigation"
            aria-modal="true"
            role="dialog"
            onClick={(event) => event.stopPropagation()}
            onKeyDown={handleDrawerKeyDown}
          >
            <div className="mgk-drawer-heading">
              <span className="mgk-drawer-title">Explore MGK</span>
              <button
                ref={closeButtonRef}
                type="button"
                className="mgk-header-icon mgk-mobile-icon"
                aria-label="Close navigation menu"
                onClick={closeMenu}
              >
                <X aria-hidden="true" />
              </button>
            </div>
            <Link href={accountHref} className="mgk-drawer-account" onClick={closeMenu}>
              <User aria-hidden="true" />
              {loggedIn ? "My Account" : "Sign In"}
            </Link>
            <div className="mgk-drawer-links">
              {NAV_LINKS.map((link) => (
                <Link key={link.href} href={link.href} onClick={closeMenu}>{link.label}</Link>
              ))}
              <Link href="/wishlist" onClick={closeMenu}>Wishlist</Link>
            </div>
          </nav>
        </div>
      )}
    </header>
  );
}
