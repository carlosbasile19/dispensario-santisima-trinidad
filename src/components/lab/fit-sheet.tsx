"use client";

import { useLayoutEffect, useRef } from "react";

// One sheet that holds the whole boleta (oficio). The results take the
// biggest type that still fits on it: many of the patients are elderly. The
// size is found by measuring, not guessed: the results are scaled with CSS
// zoom, which lays the text out again at that size (lines wrap as they would),
// and the boleta's height is checked against the sheet. One column first, as
// big as LARGEST and no smaller than ONE_COLUMN; when that does not fit, two
// columns, down to SMALLEST. Below the boleta the sheet stays blank, to be cut
// off: when that strip is worth cutting, the sheet shows the cut line.
//
// It works on the DOM the server rendered: [data-fit=boleta] is everything
// printed, [data-fit=results] the part that is scaled. The attributes it sets
// (data-cols, data-room, data-overflow, the zoom) are not React props, so a
// re-render keeps them until the next fit.

/** Zoom of the results: 1 is the half-sheet boleta's 9.5 px rows; 1.6 makes them 15 px (11 pt). */
const LARGEST = 1.6;
/** Smallest zoom for one column; below it two columns give bigger type. */
const ONE_COLUMN = 1.3;
/** Smallest zoom at all. A report that does not fit even so runs onto a second sheet rather than being cut. */
const SMALLEST = 0.85;
const STEP = 0.05;
/** Kept blank at the foot of the sheet: printers do not print the last few millimetres. */
const FOOT = 0.4 * 96;
/** Blank paper below the boleta worth a cut line. */
const ROOM = 0.9 * 96;

export function FitSheet({ width, height, children }: { width: string; height: string; children: React.ReactNode }) {
  const sheet = useRef<HTMLDivElement>(null);

  // No dependencies: every render may have changed the results (the editor's preview redraws as results are typed).
  useLayoutEffect(() => {
    const root = sheet.current;
    const boleta = root?.querySelector<HTMLElement>("[data-fit=boleta]");
    const results = root?.querySelector<HTMLElement>("[data-fit=results]");
    if (!root || !boleta || !results) return;

    const fit = () => {
      delete root.dataset.overflow;
      const limit = root.clientHeight - FOOT;
      const fitsAt = (cols: 1 | 2, zoom: number) => {
        results.dataset.cols = String(cols);
        results.style.zoom = zoom.toFixed(3);
        return boleta.offsetHeight <= limit;
      };
      // The biggest zoom on the STEP grid between low and high that fits, or null.
      const biggest = (cols: 1 | 2, low: number, high: number) => {
        if (!fitsAt(cols, low)) return null;
        let fits = 0;
        let fails = Math.round((high - low) / STEP) + 1;
        while (fails - fits > 1) {
          const mid = Math.floor((fits + fails) / 2);
          if (fitsAt(cols, low + mid * STEP)) fits = mid;
          else fails = mid;
        }
        return low + fits * STEP;
      };

      let cols: 1 | 2 = 1;
      let zoom = biggest(1, ONE_COLUMN, LARGEST);
      if (zoom === null) {
        cols = 2;
        zoom = biggest(2, SMALLEST, LARGEST);
      }
      const fits = fitsAt(cols, zoom ?? SMALLEST);
      if (!fits) root.dataset.overflow = "";
      if (fits && limit - boleta.offsetHeight >= ROOM) root.dataset.room = "";
      else delete root.dataset.room;
    };

    fit();
    // The web fonts may arrive after the first measure, with other widths.
    let live = true;
    void document.fonts?.ready.then(() => live && fit());
    return () => {
      live = false;
    };
  });

  return (
    <div
      ref={sheet}
      className="boleta-sheet group/sheet relative h-(--sheet-h) overflow-hidden bg-white data-overflow:h-auto data-overflow:min-h-(--sheet-h)"
      style={{ width, "--sheet-h": height } as React.CSSProperties}
    >
      {children}
    </div>
  );
}
