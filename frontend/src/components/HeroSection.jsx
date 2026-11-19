import useReducedMotion from '../hooks/useReducedMotion';
import React, { useState, useEffect, useMemo, useRef } from 'react';
import { motion } from 'framer-motion';
import ProductInstallSection from './ProductInstallSection';
import { CrowdCanvas } from './ui/crowd-canvas';
import { TextEffect } from './core/text-effect';

export default function HeroSection({ showProducts = false, joinCode, webHref }) {
  if (showProducts) return <ProductInstallSection joinCode={joinCode} webHref={webHref} />;
  return <HomePage joinCode={joinCode} webHref={webHref} />;
}

function HomePage({ joinCode, webHref }) {
  const reduced = useReducedMotion();
  const [mounted, setMounted] = useState(false);
  const containerRef = useRef(null);
  const aboutRef = useRef(null);

  const cols = window.innerWidth < 768 ? 12 : 20;
  const rows = cols;

  useEffect(() => {
    setMounted(true);
  }, []);

  const tiles = useMemo(() => {
    return Array.from({ length: cols * rows }).map(() => Math.floor(Math.random() * 360));
  }, [cols, rows]);

  return (
    <div className="flex flex-col w-full bg-white relative">
      {/* 100vh Hero Section */}
      <div
        ref={containerRef}
        className="relative w-full h-[100vh]"
        style={{ marginTop: '0px', backgroundColor: '#ffffff' }}
      >
        {/* Sticky Background Grid that stays in viewport while scrolling */}
        <div className="absolute top-0 w-full h-[100vh] overflow-hidden pointer-events-none" style={{ clipPath: 'inset(0)' }}>
          <style>
            {`
              .interactive-3d-tile {
                width: 100%;
                height: 100%;
                border-right: 1px solid rgba(0, 0, 0, 0.05);
                border-bottom: 1px solid rgba(0, 0, 0, 0.05);
                background-color: transparent;
                transition: background-color 5s ease-out;
                cursor: crosshair;
                pointer-events: auto;
              }
              .interactive-3d-tile:hover {
                background-color: var(--hover-color, rgba(166, 102, 250, 0.35));
                transition: background-color 0s;
              }
            `}
          </style>

          {/* 3D Perspective Plane Container */}
          <div
            style={{
              position: 'absolute',
              inset: 0,
              perspective: '1200px',
              transformStyle: 'preserve-3d',
              pointerEvents: 'none',
            }}
          >
            <div
              style={{
                position: 'absolute',
                left: '50%',
                top: '40%',
                width: '140rem',
                height: '140rem',
                transform: 'translate(-50%, -50%) rotateX(68deg) rotateY(0deg) rotateZ(0deg) scale(1.1)',
                transformStyle: 'preserve-3d',
                display: 'grid',
                gridTemplateColumns: `repeat(${cols}, 1fr)`,
                gridTemplateRows: `repeat(${rows}, 1fr)`,
                pointerEvents: 'none',
              }}
            >
              {mounted &&
                tiles.map((hue, i) => (
                  <div
                    key={i}
                    className="interactive-3d-tile"
                    style={{ '--hover-color': `hsla(${hue}, 100%, 65%, 0.6)` }}
                  />
                ))}
            </div>
          </div>

          {/* Smooth Edge Mask to fade out the grid cleanly into the white background */}
          <div
            style={{
              position: 'absolute',
              inset: 0,
              pointerEvents: 'none',
              background: 'radial-gradient(ellipse 70% 60% at 50% 30%, transparent 20%, rgba(255, 255, 255, 0.85) 60%, #ffffff 80%)',
            }}
          />
        </div>

        {/* Centered Hero Text */}
        <div className="absolute top-0 left-0 w-full h-[100vh] pointer-events-none flex flex-col items-center justify-center text-center z-20">
          <motion.h1
            initial={{ opacity: 0, y: reduced ? 0 : 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.45, ease: "easeOut" }}
            className="text-5xl sm:text-6xl md:text-7xl font-bold tracking-tight text-zinc-900 leading-tight"
          >
            Ride together. Stay connected.<br />
            Every journey, safer.
          </motion.h1>
        </div>

        {/* Crowd Canvas - Walking Peeps at the bottom of the intro screen */}
        <CrowdCanvas src="https://skiper-ui.com/images/peeps/all-peeps.png" rows={15} cols={7} />
      </div>



      {/* About Section */}
      <div ref={aboutRef} className="w-full h-screen relative z-10 flex flex-col items-center justify-center px-6 bg-white">
        <TextEffect
          per="word"
          preset="fade"
          as="p"
          triggerRef={aboutRef}
          className="text-3xl md:text-5xl lg:text-6xl font-medium tracking-tight text-zinc-900 max-w-5xl text-center leading-snug"
        >
          RiderSync is a connected riding platform built to make every group ride safer, smarter, and more enjoyable.
        </TextEffect>
      </div>

      <ProductInstallSection joinCode={joinCode} webHref={webHref} />
    </div>
  );
}
