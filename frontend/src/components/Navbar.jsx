"use client";
import React, { useState, useEffect } from "react";
import { Link, useLocation } from "react-router-dom";
import { cn } from "@/lib/utils";
import { useAuth } from '../context/AuthContext';

export default function Navbar({ onOpenAuth }) {
  const { user, handleLogout } = useAuth();
  const [hidden, setHidden] = useState(false);
  const location = useLocation();

  useEffect(() => {
    let lastScrollY = window.scrollY;
    
    const handleScroll = () => {
      const currentScrollY = window.scrollY;
      
      // Hide if scrolling down and past the top 50px
      if (currentScrollY > lastScrollY && currentScrollY > 50) {
        setHidden(true);
      } 
      // Show if scrolling up
      else if (currentScrollY < lastScrollY) {
        setHidden(false);
      }
      
      lastScrollY = currentScrollY;
    };

    window.addEventListener("scroll", handleScroll, { passive: true });
    return () => window.removeEventListener("scroll", handleScroll);
  }, []);

  const navItems = [
    { label: "Home", path: "/" },
    { label: "Explorer", path: "/maps" },
    { label: "Rides", path: "/rides" },
    ...(user
      ? [
        { label: "Garage", path: "/garage" },
        { label: "SOS", path: "/contacts" },
        { label: "Profile", path: "/profile" },
        ...(user.role === 'ROLE_ADMIN' ? [{ label: "Admin", path: "/admin" }] : []),
      ]
      : []),
  ];

  const initials = (user?.full_name || user?.email || "")
    .trim()
    .split(/\s+/)
    .map((w) => w[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();

  return (
    <header 
      className={cn(
        "fixed top-0 inset-x-0 z-50 flex justify-center bg-white/80 backdrop-blur-xl border-b border-black/[0.08] shadow-[0_1px_2px_rgba(0,0,0,0.02)] transition-all ease-in-out duration-300",
        hidden ? "-translate-y-full opacity-0 pointer-events-none" : "translate-y-0 opacity-100 pointer-events-auto"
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
              style={{ height: '110px', width: 'auto' }}
            />
          </Link>
        </div>

        {/* Center: Tabs */}
        <div className="hidden md:flex items-center">
          <ul className="flex items-center gap-8">
            {navItems.map((item) => {
              const isActive = location.pathname === item.path;
              return (
                <li key={item.path} className="relative">
                  <Link
                    to={item.path}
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
                    {item.label}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>

        {/* Right: Action */}
        <div className="flex items-center justify-end gap-4">
          {user ? (
            <div className="flex items-center gap-3">
              <span className="text-[14px] font-medium text-zinc-700 hidden sm:block">
                {user.full_name || user.email}
              </span>
              <div className="w-8 h-8 rounded-full bg-zinc-900 text-white text-[11px] font-bold flex items-center justify-center shrink-0">
                {initials || "?"}
              </div>
              <button
                onClick={handleLogout}
                className="hidden sm:inline-flex h-9 px-4 items-center rounded-full text-[13px] font-medium text-zinc-600 hover:text-black hover:bg-black/[0.04] transition-colors cursor-pointer border border-transparent hover:border-black/[0.08]"
              >
                Sign out
              </button>
            </div>
          ) : (
            <button
              onClick={onOpenAuth}
              className="bg-black text-white text-[15px] font-medium rounded-2xl hover:bg-zinc-800 transition-all cursor-pointer shadow-md"
              style={{ padding: '12px 32px' }}
            >
              Start riding
            </button>
          )}
        </div>
      </nav>
    </header>
  );
}
