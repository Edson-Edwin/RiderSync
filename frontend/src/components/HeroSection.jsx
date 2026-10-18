import useReducedMotion from '../hooks/useReducedMotion';
import React, { useState, useEffect, useMemo, useRef } from 'react';
import { motion } from 'framer-motion';
import { Tilt } from './core/tilt';
import { CrowdCanvas } from './ui/crowd-canvas';
import { TextEffect } from './core/text-effect';

export default function HeroSection() {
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

      {/* Our Products Section - Full Screen */}
      <div className="w-full min-h-[100vh] relative z-10 flex flex-col items-center justify-center px-6 py-24 bg-white">
        <motion.div
          initial={{ opacity: 0, y: reduced ? 0 : 12 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, margin: "-10%" }}
          transition={{ duration: 0.45, ease: "easeOut" }}
          className="w-full max-w-5xl mx-auto"
        >
          <h2 className="text-3xl md:text-5xl font-medium tracking-tight text-zinc-900 text-center block w-full">Our Products</h2>

          {/* Guaranteed Structural Spacer */}
          <div className="w-full h-32 md:h-48 flex-shrink-0"></div>

          <div className="flex flex-col md:flex-row justify-center items-center gap-8 md:gap-12 w-full max-w-6xl mx-auto">
            {/* Android Card Wrapper */}
            <Tilt rotationFactor={8} isRevese className="relative flex flex-col items-center group cursor-pointer pt-4 md:pt-0">

              {/* Dynamic Island (Outside Top) */}
              <div className="absolute -top-14 z-50 flex items-center justify-between px-2 py-2 bg-white/10 backdrop-blur-xl border-[1px] border-black/10 rounded-full shadow-[0_8px_16px_-6px_rgba(0,0,0,0.1)] w-[180px] h-9 transition-[opacity,transform,border-color,box-shadow] duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] overflow-hidden">
                <div className="w-5 h-5 rounded-full flex items-center justify-center z-10">
                  <div className="w-1.5 h-1.5 bg-green-500 rounded-full shadow-[0_0_6px_#22c55e]"></div>
                </div>
                <span className="text-black font-bold text-[11px] tracking-[0.2em] uppercase absolute left-1/2 -translate-x-1/2 z-0 whitespace-nowrap">
                  Android Native
                </span>
                <div className="w-5 h-5 rounded-full bg-black/5 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-[opacity,transform,border-color,box-shadow] duration-300 delay-100 scale-50 group-hover:scale-100 z-10">
                  <svg className="w-3 h-3 text-black" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
                  </svg>
                </div>
              </div>

              {/* Android Card */}
              <div className="flex flex-col items-center w-[300px] md:w-[340px] h-[480px] bg-white/95 backdrop-blur-2xl border-[1px] border-black/20 rounded-[2.5rem] p-8 pt-10 transition-[opacity,transform,border-color,box-shadow] duration-300 flex-shrink-0 overflow-hidden relative">

                {/* Subtle gradient glow inside the card */}
                <div className="absolute inset-0 bg-gradient-to-b from-black/5 to-transparent opacity-0 group-hover:opacity-100 transition-opacity duration-500 pointer-events-none"></div>

                {/* Card Header (Centered) */}
                <div className="flex flex-col items-center text-center w-full z-10 mt-10 gap-4">
                  <h3 className="text-4xl md:text-5xl font-black text-black tracking-tighter leading-none">
                    RiderSync
                  </h3>
                  <p className="text-black/50 font-semibold tracking-[0.1em] text-xs uppercase">
                    Official APK • v2.0
                  </p>
                </div>

                {/* Center Presentation Graphic */}
                <div className="relative w-full flex-1 flex items-center justify-center mt-6 z-10">

                  {/* Orbiting Rings */}
                  <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[340px] h-[340px] border-[1px] border-black/10 rounded-full border-dashed group-hover:-rotate-90 transition-transform duration-[10000ms] ease-linear pointer-events-none"></div>
                  <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[220px] h-[220px] border-[1px] border-black/5 rounded-full group-hover:rotate-180 transition-transform duration-[6000ms] ease-linear pointer-events-none">
                    <div className="absolute top-0 left-1/2 -translate-x-1/2 -translate-y-1/2 w-2 h-2 bg-black rounded-full"></div>
                  </div>

                  {/* Massive Android App Icon */}
                  <div className="relative w-32 h-32 transition-transform duration-500 ease-out">
                    {/* Shadow */}
                    <div className="absolute inset-0 bg-black/20 rounded-[2.5rem] blur-xl translate-y-4"></div>

                    {/* Icon Body */}
                    <div className="absolute inset-0 bg-black rounded-[2.5rem] border border-white/20 shadow-2xl flex flex-col items-center justify-center transform transition-transform duration-500">
                      <svg className="w-14 h-14 text-white" viewBox="0 0 24 24" fill="currentColor">
                        <path d="M17.523 15.3414c-.5511 0-.9993-.4486-.9993-.9997s.4482-.9993.9993-.9993c.5511 0 .9993.4482.9993.9993.0004.5511-.4482.9997-.9993.9997m-11.046 0c-.5511 0-.9993-.4486-.9993-.9997s.4482-.9993.9993-.9993c.5511 0 .9993.4482.9993.9993 0 .5511-.4482.9997-.9993.9997m11.4045-6.02l1.9973-3.4592c.1158-.2018.0461-.4589-.1554-.575-.2018-.1165-.4589-.0461-.575.1554l-1.9969 3.4604C15.819 8.246 13.9781 7.7663 12 7.7663c-1.9781 0-3.819.4797-5.1516 1.1367L4.8515 5.4428c-.1158-.2015-.3732-.2716-.575-.1554-.2014.1161-.2712.3732-.1554.575l1.9973 3.4592C2.6889 11.1867.3432 14.6589 0 18.761h24c-.3432-4.1021-2.6889-7.5743-6.1185-9.4396" />
                      </svg>
                    </div>
                  </div>
                </div>
              </div>
            </Tilt>

            {/* iOS Card Wrapper */}
            <Tilt rotationFactor={8} isRevese className="relative flex flex-col items-center group cursor-pointer pt-4 md:pt-0">

              {/* Dynamic Island (Outside Top) */}
              <div className="absolute -top-14 z-50 flex items-center justify-between px-2 py-2 bg-white/10 backdrop-blur-xl border-[1px] border-black/10 rounded-full shadow-[0_8px_16px_-6px_rgba(0,0,0,0.1)] w-[180px] h-9 transition-[opacity,transform,border-color,box-shadow] duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] overflow-hidden">
                <div className="w-5 h-5 rounded-full flex items-center justify-center z-10">
                  <div className="w-1.5 h-1.5 bg-orange-500 rounded-full shadow-[0_0_6px_#f97316]"></div>
                </div>
                <span className="text-black font-bold text-[11px] tracking-[0.2em] uppercase absolute left-1/2 -translate-x-1/2 z-0 whitespace-nowrap">
                  iOS Native
                </span>
                <div className="w-5 h-5 rounded-full bg-black/5 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-[opacity,transform,border-color,box-shadow] duration-300 delay-100 scale-50 group-hover:scale-100 z-10">
                  <svg className="w-3 h-3 text-black" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
                  </svg>
                </div>
              </div>

              {/* iOS Card */}
              <div className="flex flex-col items-center w-[300px] md:w-[340px] h-[480px] bg-white/95 backdrop-blur-2xl border-[1px] border-black/20 rounded-[2.5rem] p-8 pt-10 transition-[opacity,transform,border-color,box-shadow] duration-300 flex-shrink-0 overflow-hidden relative">

                {/* Subtle gradient glow inside the card */}
                <div className="absolute inset-0 bg-gradient-to-b from-black/5 to-transparent opacity-0 group-hover:opacity-100 transition-opacity duration-500 pointer-events-none"></div>

                {/* Card Header (Centered) */}
                <div className="flex flex-col items-center text-center w-full z-10 mt-10 gap-4">
                  <h3 className="text-4xl md:text-5xl font-black text-black tracking-tighter leading-none">
                    RiderSync
                  </h3>
                  <p className="text-black/50 font-semibold tracking-[0.1em] text-xs uppercase">
                    TestFlight • Beta
                  </p>
                </div>

                {/* Center Presentation Graphic */}
                <div className="relative w-full flex-1 flex items-center justify-center mt-6 z-10">

                  {/* Orbiting Rings */}
                  <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[340px] h-[340px] border-[1px] border-black/10 rounded-full border-dashed group-hover:-rotate-90 transition-transform duration-[10000ms] ease-linear pointer-events-none"></div>
                  <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[220px] h-[220px] border-[1px] border-black/5 rounded-full group-hover:rotate-180 transition-transform duration-[6000ms] ease-linear pointer-events-none">
                    <div className="absolute top-0 left-1/2 -translate-x-1/2 -translate-y-1/2 w-2 h-2 bg-black rounded-full"></div>
                  </div>

                  {/* Massive Apple App Icon */}
                  <div className="relative w-32 h-32 transition-transform duration-500 ease-out">
                    {/* Shadow */}
                    <div className="absolute inset-0 bg-black/20 rounded-[2.5rem] blur-xl translate-y-4"></div>

                    {/* Icon Body */}
                    <div className="absolute inset-0 bg-black rounded-[2.5rem] border border-white/20 shadow-2xl flex flex-col items-center justify-center transform transition-transform duration-500">
                      <svg className="w-14 h-14 text-white pb-1" viewBox="0 0 24 24" fill="currentColor">
                        <path d="M12.152 6.896c-.948 0-2.415-1.078-3.96-1.04-2.04.027-3.91 1.183-4.961 3.014-2.117 3.675-.546 9.103 1.519 12.09 1.013 1.454 2.208 3.09 3.792 3.039 1.52-.065 2.09-.987 3.935-.987 1.831 0 2.35.987 3.96.948 1.637-.026 2.676-1.48 3.676-2.948 1.156-1.688 1.636-3.325 1.662-3.415-.039-.013-3.182-1.221-3.22-4.857-.026-3.04 2.48-4.494 2.597-4.559-1.429-2.09-3.623-2.324-4.39-2.376-2-.156-3.675 1.09-4.61 1.09zM15.53 3.83c.843-1.012 1.4-2.427 1.245-3.83-1.207.052-2.662.805-3.532 1.818-.68.754-1.35 2.208-1.169 3.573 1.35.105 2.61-.676 3.455-1.56z" />
                      </svg>
                    </div>
                  </div>
                </div>
              </div>
            </Tilt>
          </div>
        </motion.div>
      </div>

    </div>
  );
}


