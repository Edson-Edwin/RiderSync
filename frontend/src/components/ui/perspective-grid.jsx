import React, { useEffect, useState, useMemo } from "react";
import { cn } from "@/lib/utils";

/**
 * PerspectiveGrid Component
 * Subtle, high-precision 3D grid plane tailored for light mode off-white background.
 */
export function PerspectiveGrid({
  className,
  rows = 20,
  cols = 20,
  gridSize,
  showOverlay = true,
  fadeRadius = 85,
}) {
  const [mounted, setMounted] = useState(false);
  const numRows = rows || gridSize || 20;
  const numCols = cols || gridSize || 20;

  useEffect(() => {
    setMounted(true);
  }, []);

  const tiles = useMemo(
    () => Array.from({ length: numRows * numCols }),
    [numRows, numCols]
  );

  return (
    <div
      className={cn(
        "relative w-full h-full overflow-hidden bg-[#eef0f3] text-black select-none pointer-events-none",
        "[--fade-stop:#eef0f3]",
        className
      )}
      style={{
        perspective: "1200px",
        transformStyle: "preserve-3d",
      }}
    >
      {/* 3D Perspective Plane Container */}
      <div
        className="absolute origin-center"
        style={{
          left: "50%",
          top: "40%",
          width: "110rem",
          height: "110rem",
          transform:
            "translate(-50%, -50%) rotateX(68deg) rotateY(0deg) rotateZ(0deg) scale(1.5)",
          transformStyle: "preserve-3d",
          display: "grid",
          gridTemplateColumns: `repeat(${numCols}, 1fr)`,
          gridTemplateRows: `repeat(${numRows}, 1fr)`,
        }}
      >
        {/* Crisp Linear Grid Lines */}
        <div
          className="absolute inset-0 opacity-25"
          style={{
            backgroundImage: `
              linear-gradient(to right, rgba(0, 0, 0, 0.08) 1px, transparent 1px),
              linear-gradient(to bottom, rgba(0, 0, 0, 0.08) 1px, transparent 1px)
            `,
            backgroundSize: `${100 / numCols}% ${100 / numRows}%`,
          }}
        />

        {/* Grid Tiles */}
        {mounted &&
          tiles.map((_, i) => (
            <div
              key={i}
              className="w-full h-full bg-transparent"
              style={{
                border: "1px solid rgba(0, 0, 0, 0.04)",
              }}
            />
          ))}
      </div>

      {/* #a666fa Soft Antigravity Ambient Lighting Overlay */}
      <div
        className="absolute inset-0 z-0 opacity-30 mix-blend-multiply"
        style={{
          background: `radial-gradient(ellipse 65% 55% at 50% 35%, rgba(166, 102, 250, 0.25) 0%, rgba(166, 102, 250, 0.04) 50%, transparent 80%)`,
        }}
      />

      {/* Radial Gradient Edge Mask */}
      {showOverlay && (
        <div
          className="absolute inset-0 z-10"
          style={{
            background: `radial-gradient(ellipse 75% 60% at 50% 25%, transparent 20%, rgba(238, 240, 243, 0.85) 65%, #eef0f3 ${fadeRadius}%)`,
          }}
        />
      )}
    </div>
  );
}

export default PerspectiveGrid;
