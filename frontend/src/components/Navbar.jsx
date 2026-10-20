"use client";
import useReducedMotion from '../hooks/useReducedMotion';
import React, { useState, useEffect, useRef } from "react";
import { Link, useLocation } from "react-router-dom";
import { motion, AnimatePresence } from "framer-motion";
import { fadeTransition, motionTransition } from "../lib/motion";
import { cn } from "@/lib/utils";
import { Menu } from "lucide-react";
import MobileNavigation from "./core/MobileNavigation";
import { useAuth } from '../context/AuthContext';
import UserAvatar from './core/UserAvatar';

export default function Navbar({ onOpenAuth }) {
  const { user, handleLogout } = useAuth();
  const reduced = useReducedMotion();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const dropdownRef = useRef(null);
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

  useEffect(() => {
    const handleClickOutside = (event) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target)) {
        setDropdownOpen(false);
      }
    };
    
    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        setDropdownOpen(false);
      }
    };

    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, []);

  const inRideChat = /^\/rides\/[^/]+\/chat\/?$/.test(location.pathname);
  const navItems = [
    { label: "Explorer", path: "/maps" },
    { label: "Rides", path: "/rides", active: !inRideChat && (location.pathname === '/rides' || location.pathname.startsWith('/rides/')) },
    { label: "Messages", path: "/messages", active: inRideChat || location.pathname === '/messages' },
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
            <ul className="flex items-center gap-8">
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
            <div className="flex items-center gap-3 relative" ref={dropdownRef}>
              <span className="text-[14px] font-medium text-zinc-700 hidden xl:block">
                {user.full_name || user.email}
              </span>
              <button 
                aria-label="Account menu"
                onClick={() => setDropdownOpen(!dropdownOpen)}
                className="desktop-account-toggle w-8 h-8 rounded-full bg-zinc-900 text-white text-[11px] font-bold flex items-center justify-center shrink-0 cursor-pointer focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-black"
                aria-haspopup="true"
                aria-expanded={dropdownOpen}
              >
                <UserAvatar user={user} />
              </button>
              
              <button type="button" className="mobile-menu-toggle" aria-label="Open navigation" aria-expanded={mobileMenuOpen} aria-controls="mobile-navigation" onClick={() => setMobileMenuOpen(true)}><Menu size={24} /></button>
              {/* Dropdown Menu */}
              <AnimatePresence>
              {dropdownOpen && (
                <motion.div initial={{ opacity: 0, y: reduced ? 0 : -6 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: reduced ? 0 : -4 }} transition={fadeTransition} className="absolute top-full right-0 mt-2 w-56 bg-white rounded-xl shadow-lg border border-black/[0.08] overflow-hidden flex flex-col py-1 z-50">
                  <Link 
                    to="/profile"
                    onClick={() => setDropdownOpen(false)}
                    className="flex items-center gap-3 px-4 py-3 text-sm text-zinc-700 hover:bg-zinc-50 hover:text-black transition-colors"
                  >
                    <svg className="w-5 h-5 text-zinc-500" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
                    </svg>
                    <div className="flex flex-col">
                      <span className="font-medium">Profile</span>
                      <span className="text-xs text-zinc-500">View and manage your profile</span>
                    </div>
                  </Link>
                  <div className="h-px bg-black/[0.04] w-full my-1"></div>
                  <button 
                    onClick={() => {
                      setDropdownOpen(false);
                      handleLogout();
                    }}
                    className="flex items-center gap-3 px-4 py-3 text-sm text-zinc-700 hover:bg-zinc-50 hover:text-black transition-colors text-left w-full cursor-pointer"
                  >
                    <svg className="w-5 h-5 text-zinc-500" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1" />
                    </svg>
                    <div className="flex flex-col">
                      <span className="font-medium">Sign out</span>
                      <span className="text-xs text-zinc-500">Sign out of your RiderSync account</span>
                    </div>
                  </button>
                </motion.div>
              )}
              </AnimatePresence>
            </div>
          ) : (
            <button
              onClick={onOpenAuth}
              className="bg-black text-white text-[15px] font-medium rounded-2xl hover:bg-zinc-800 transition-colors cursor-pointer shadow-md"
              style={{ padding: '12px 32px' }}
            >
              Start riding
            </button>
          )}
        </div>
      </nav>
    </header>
    {user && <MobileNavigation open={mobileMenuOpen} onClose={() => setMobileMenuOpen(false)} onLogout={handleLogout} links={[
      ...navItems, { label: 'My Garage', path: '/garage' }, { label: 'Emergency Contacts', path: '/contacts' },
      { label: 'My Profile', path: '/profile' }, { label: 'My Tickets', path: '/my-tickets' },
      { label: 'Agency Portal', path: '/rental-owner/dashboard' },
    ]} />}
    </>
  );
}
