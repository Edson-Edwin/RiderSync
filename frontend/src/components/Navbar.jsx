"use client";
import useReducedMotion from '../hooks/useReducedMotion';
import React, { useState, useEffect } from "react";
import { Link, useLocation } from "react-router-dom";
import { motion } from "framer-motion";
import { motionTransition } from "../lib/motion";
import { cn } from "@/lib/utils";
import { Menu } from "lucide-react";
import MobileNavigation from "./core/MobileNavigation";
import { useAuth } from '../context/AuthContext';
import AccountMenu from './core/AccountMenu';

export default function Navbar({ onOpenAuth }) {
  const { user, handleLogout } = useAuth();
  const reduced = useReducedMotion();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const location = useLocation();
  const ownerRoute = location.pathname.startsWith('/rental-owner');
  useEffect(() => { setMobileMenuOpen(false); setDropdownOpen(false); setHidden(false); }, [location.pathname]);
  useEffect(() => {
    const media = window.matchMedia('(min-width: 1024px)');
    const closeOnDesktop = () => { if (media.matches) setMobileMenuOpen(false); };
    media.addEventListener('change', closeOnDesktop);
    return () => media.removeEventListener('change', closeOnDesktop);
  }, []);

  useEffect(() => {
    let anchor = window.scrollY;
    let frame = null;
    const update = () => {
      frame = null;
      const current = Math.max(0, window.scrollY);
      // Small trackpad/touch reversals should not flicker the navigation.
      if (current < 50) { setHidden(false); anchor = current; return; }
      if (Math.abs(current - anchor) < 12) return;
      const down = current > anchor;
      setHidden(down);
      if (down) setDropdownOpen(false);
      anchor = current;
    };
    const handleScroll = () => { if (frame === null) frame = requestAnimationFrame(update); };
    window.addEventListener("scroll", handleScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", handleScroll);
      if (frame !== null) cancelAnimationFrame(frame);
    };
  }, []);

  const inRideChat = /^\/rides\/[^/]+\/chat\/?$/.test(location.pathname);
  const navItems = [
    { label: "Explorer", path: "/maps" },
    { label: "Rides", path: "/rides", active: !inRideChat && (location.pathname === '/rides' || location.pathname.startsWith('/rides/')) },
    { label: "Messages", path: "/messages", active: inRideChat || location.pathname === '/messages' },
    { label: "Clubs", path: "/clubs" },
    { label: "Events", path: "/events" },
    { label: "Rent Bike", path: "/rent" },
    ...(user && user.role === 'ROLE_ADMIN' ? [{ label: "Admin", path: "/admin" }] : []),
  ];

  return (
    <>
    <header 
      className={cn(
        "fixed top-0 inset-x-0 z-50 flex justify-center bg-white/80 backdrop-blur-xl border-b border-black/[0.08] shadow-[0_1px_2px_rgba(0,0,0,0.02)] transition-[transform,opacity] ease-out duration-200",
        hidden && !mobileMenuOpen && !ownerRoute ? "-translate-y-full opacity-0 pointer-events-none" : "translate-y-0 opacity-100 pointer-events-auto"
      )}
    >
      <nav className="w-full max-w-7xl px-4 sm:px-6 h-16 flex items-center justify-between">

        {/* Left: Logo */}
        <div className="flex items-center">
          <Link
            to="/"
            className="flex items-center hover:opacity-80 transition-opacity cursor-pointer"
            aria-label="Home"
          >
            <img
              src="/Logo-transparent.png"
              alt="RiderSync Logo"
              className="object-contain mix-blend-multiply"
              style={{ height: '58px', width: '110px', objectFit: 'contain' }}
            />
          </Link>
        </div>

        {/* Center: Tabs */}
        <div className="hidden lg:flex items-center">
          {user && (
            <ul className="flex items-center gap-1 xl:gap-4">
              {navItems.map((item) => {
              const isActive = item.active ?? (item.path === '/rent'
                  ? location.pathname.startsWith('/rent')
                  : location.pathname === item.path || location.pathname.startsWith(`${item.path}/`));
                return (
                  <li key={item.path} className="relative">
                    <Link
                      to={item.path}
                      aria-current={isActive ? "page" : undefined}
                      className={cn(
                        "relative z-10 px-4 py-2 flex items-center rounded-full cursor-pointer",
                        "text-[16px] font-medium transition-colors duration-200",
                        "focus-visible:outline-none",
                        isActive
                          ? "text-black"
                          : "text-zinc-500 hover:text-black"
                      )}
                      style={{ fontSize: '16.5px' }}
                    >
                      {isActive && <motion.span layoutId="nav-selection" className="absolute inset-0 rounded-full bg-zinc-100 -z-10" transition={reduced ? { duration: 0 } : motionTransition} />}
                      {item.label}
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {/* Right: Action */}
        <div className="flex items-center justify-end gap-4">
          {user ? (
            <div className="flex items-center gap-3 relative">
              <AccountMenu user={user} open={dropdownOpen} onOpenChange={next => { setDropdownOpen(next); if (next) setMobileMenuOpen(false); }} onSignOut={handleLogout} />

              <button type="button" className="mobile-menu-toggle" aria-label="Open navigation" aria-expanded={mobileMenuOpen} aria-controls="mobile-navigation" onClick={() => { setDropdownOpen(false); setMobileMenuOpen(true); }}><Menu size={24} /></button>

            </div>
          ) : (
            <>
            <Link to="/clubs" className="text-sm font-semibold">Clubs</Link>
            <button
              onClick={onOpenAuth}
              className="bg-black text-white text-[15px] font-medium rounded-2xl hover:bg-zinc-800 transition-colors cursor-pointer shadow-md"
              style={{ padding: '12px 32px' }}
            >
              Start riding
            </button>
            </>
          )}
        </div>
      </nav>
    </header>
    {user && <MobileNavigation open={mobileMenuOpen} onClose={() => setMobileMenuOpen(false)} onLogout={handleLogout} links={[
      ...navItems, { label: 'Shared locations', path: '/shared-locations' }, { label: 'My Garage', path: '/garage' }, { label: 'Emergency Contacts', path: '/contacts' },
      { label: 'My Profile', path: '/profile' }, { label: 'Notifications', path: '/notifications' }, { label: 'My Tickets', path: '/my-tickets' },
      { label: 'Agency Portal', path: '/rental-owner/dashboard' },
    ]} />}
    </>
  );
}
