/**
 * PanelResizer.tsx — Phase 4 (§10): drag handle between the Series
 * Browser / center workspace / Clinical Inspector.
 *
 * A 4 px vertical separator (role="separator", keyboard-operable with
 * Left/Right arrows). Dragging reports the horizontal delta; the parent
 * clamps the resulting panel width. Pointer capture keeps the drag alive
 * outside the handle; `touch-action: none` keeps touch drags from
 * scrolling the page mid-resize.
 */

import { useRef, useState } from 'react';

interface Props {
  ariaLabel: string;
  /** Current width in px (for aria-valuenow). */
  width: number;
  min: number;
  max: number;
  onResize: (deltaPx: number) => void;
  onResizeByKey: (deltaPx: number) => void;
}

export default function PanelResizer({ ariaLabel, width, min, max, onResize, onResizeByKey }: Props) {
  const [dragging, setDragging] = useState(false);
  const lastXRef = useRef(0);

  return (
    <div
      className={`panel-resizer${dragging ? ' dragging' : ''}`}
      role="separator"
      aria-orientation="vertical"
      aria-label={ariaLabel}
      aria-valuenow={Math.round(width)}
      aria-valuemin={min}
      aria-valuemax={max}
      tabIndex={0}
      onPointerDown={(e) => {
        e.preventDefault();
        lastXRef.current = e.clientX;
        setDragging(true);
        (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
      }}
      onPointerMove={(e) => {
        if (!dragging) return;
        const dx = e.clientX - lastXRef.current;
        if (dx !== 0) {
          lastXRef.current = e.clientX;
          onResize(dx);
        }
      }}
      onPointerUp={() => setDragging(false)}
      onPointerCancel={() => setDragging(false)}
      onKeyDown={(e) => {
        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          onResizeByKey(-8);
        } else if (e.key === 'ArrowRight') {
          e.preventDefault();
          onResizeByKey(8);
        }
      }}
    />
  );
}
