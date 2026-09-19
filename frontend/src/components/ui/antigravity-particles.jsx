import React, { useMemo } from 'react';

/**
 * AntigravityParticles Component
 * Renders the iconic radial colorful particle explosion pattern from Google Antigravity landing page.
 */
export function AntigravityParticles({ count = 120 }) {
  const particles = useMemo(() => {
    const colors = [
      '#a666fa', // Purple
      '#3b82f6', // Blue
      '#f59e0b', // Amber
      '#10b981', // Emerald
      '#ef4444', // Red
      '#8b5cf6', // Violet
      '#06b6d4', // Cyan
    ];

    const result = [];
    for (let i = 0; i < count; i++) {
      // Radial distribution from center
      const angle = Math.random() * Math.PI * 2;
      const minRadius = 160; // Keep center text clear
      const maxRadius = 600;
      const radius = minRadius + Math.pow(Math.random(), 1.5) * (maxRadius - minRadius);
      
      const x = Math.cos(angle) * radius;
      const y = Math.sin(angle) * radius;
      const size = Math.random() * 4 + 2.5; // Dot size between 2.5px and 6.5px
      const color = colors[Math.floor(Math.random() * colors.length)];
      const opacity = Math.random() * 0.6 + 0.35;
      const duration = Math.random() * 4 + 3;
      const delay = Math.random() * 2;

      result.push({ id: i, x, y, size, color, opacity, duration, delay });
    }
    return result;
  }, [count]);

  return (
    <div className="absolute inset-0 overflow-hidden pointer-events-none z-0 flex items-center justify-center">
      <div className="relative w-full h-full max-w-6xl max-h-[800px] flex items-center justify-center">
        {particles.map((p) => (
          <div
            key={p.id}
            className="absolute rounded-full transition-transform duration-1000 ease-out"
            style={{
              width: `${p.size}px`,
              height: `${p.size}px`,
              backgroundColor: p.color,
              opacity: p.opacity,
              transform: `translate(${p.x}px, ${p.y}px)`,
              boxShadow: `0 0 6px ${p.color}40`,
            }}
          />
        ))}
      </div>
    </div>
  );
}

export default AntigravityParticles;
