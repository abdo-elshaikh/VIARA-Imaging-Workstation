/**
 * Icon.tsx — hand-written inline SVG icon set (design refresh, 2026-12-01).
 *
 * Visual only: every icon is a stroke-based 24x24 SVG, drawn inline
 * (no external icon library, no CDN, no webfont, no emoji). Icons are
 * always aria-hidden; the button keeps its existing accessible name
 * (same visible text or an explicit aria-label) — see the call sites.
 *
 * One consistent style: stroke currentColor, strokeWidth 1.8, round
 * caps/joins, fill none unless the shape is a solid marker (play,
 * pause, star-filled, layout cells).
 */

export type IconName =
  | 'layout1x1'
  | 'layout1x2'
  | 'layout2x1'
  | 'layout2x2'
  | 'layout2x3'
  | 'layout3x3'
  | 'stack'
  | 'cube'
  | 'contrast'
  | 'zoom'
  | 'move'
  | 'probe'
  | 'magnify'
  | 'ruler'
  | 'angle'
  | 'cobb'
  | 'bidirectional'
  | 'ellipse'
  | 'rect'
  | 'polygon'
  | 'freehand'
  | 'pin'
  | 'text'
  | 'rotateCcw'
  | 'rotateCw'
  | 'flipH'
  | 'flipV'
  | 'invert'
  | 'play'
  | 'pause'
  | 'close'
  | 'closeAll'
  | 'upload'
  | 'folderUpload'
  | 'monitor'
  | 'compare'
  | 'arrowLeft'
  | 'star'
  | 'starFilled'
  | 'download'
  | 'undo'
  | 'redo'
  | 'trash'
  | 'pencil'
  | 'sliders'
  | 'target'
  | 'plusSquare'
  | 'brush'
  | 'eraser'
  | 'pinPlus'
  | 'swap'
  | 'layers'
  | 'doc'
  | 'chevronLeft'
  | 'chevronRight'
  | 'sun'
  | 'refresh'
  | 'maximize'
  | 'minimize';

type IconProps = {
  name: IconName;
  /** Pixel size of the rendered square. Defaults to 16 (18 in patient mode via CSS). */
  size?: number;
  className?: string;
};

/** Filled shapes (no stroke) — layout cells, play/pause, filled star. */
function Filled({ name }: { name: IconName }) {
  switch (name) {
    case 'layout1x1':
      return <rect x="5" y="5" width="14" height="14" rx="1.5" />;
    case 'layout1x2':
      return (
        <>
          <rect x="4" y="5" width="7.5" height="14" rx="1" />
          <rect x="12.5" y="5" width="7.5" height="14" rx="1" />
        </>
      );
    case 'layout2x1':
      return (
        <>
          <rect x="5" y="4" width="14" height="7.5" rx="1" />
          <rect x="5" y="12.5" width="14" height="7.5" rx="1" />
        </>
      );
    case 'layout2x2':
      return (
        <>
          <rect x="4" y="4" width="7.5" height="7.5" rx="1" />
          <rect x="12.5" y="4" width="7.5" height="7.5" rx="1" />
          <rect x="4" y="12.5" width="7.5" height="7.5" rx="1" />
          <rect x="12.5" y="12.5" width="7.5" height="7.5" rx="1" />
        </>
      );
    case 'layout2x3':
      return (
        <>
          <rect x="3.5" y="4" width="5.5" height="7.5" rx="1" />
          <rect x="10" y="4" width="5.5" height="7.5" rx="1" />
          <rect x="16.5" y="4" width="5.5" height="7.5" rx="1" />
          <rect x="3.5" y="12.5" width="5.5" height="7.5" rx="1" />
          <rect x="10" y="12.5" width="5.5" height="7.5" rx="1" />
          <rect x="16.5" y="12.5" width="5.5" height="7.5" rx="1" />
        </>
      );
    case 'layout3x3':
      return (
        <>
          <rect x="3.5" y="3.5" width="4.8" height="4.8" rx="0.8" />
          <rect x="9.6" y="3.5" width="4.8" height="4.8" rx="0.8" />
          <rect x="15.7" y="3.5" width="4.8" height="4.8" rx="0.8" />
          <rect x="3.5" y="9.6" width="4.8" height="4.8" rx="0.8" />
          <rect x="9.6" y="9.6" width="4.8" height="4.8" rx="0.8" />
          <rect x="15.7" y="9.6" width="4.8" height="4.8" rx="0.8" />
          <rect x="3.5" y="15.7" width="4.8" height="4.8" rx="0.8" />
          <rect x="9.6" y="15.7" width="4.8" height="4.8" rx="0.8" />
          <rect x="15.7" y="15.7" width="4.8" height="4.8" rx="0.8" />
        </>
      );
    case 'play':
      return <path d="M8 5.5v13l11-6.5-11-6.5Z" />;
    case 'pause':
      return (
        <>
          <rect x="7" y="5" width="3.5" height="14" rx="1" />
          <rect x="13.5" y="5" width="3.5" height="14" rx="1" />
        </>
      );
    case 'starFilled':
      return (
        <path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8L3.5 9.7l5.9-.9L12 3.5Z" />
      );
    default:
      return null;
  }
}

/** Stroke shapes. */
function Stroked({ name }: { name: IconName }) {
  switch (name) {
    case 'stack':
      return (
        <>
          <path d="M12 3l9 5-9 5-9-5 9-5Z" />
          <path d="M3.5 13.5L12 18l8.5-4.5" />
        </>
      );
    case 'cube':
      return (
        <>
          <path d="M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3Z" />
          <path d="M12 12l8-4.5M12 12v9M12 12L4 7.5" />
        </>
      );
    case 'contrast':
      return (
        <>
          <circle cx="12" cy="12" r="8.5" />
          <path d="M12 3.5a8.5 8.5 0 0 1 0 17Z" fill="currentColor" stroke="none" />
        </>
      );
    case 'zoom':
      return (
        <>
          <circle cx="11" cy="11" r="6.5" />
          <path d="M15.8 15.8L20.5 20.5" />
          <path d="M11 8.5v5M8.5 11h5" />
        </>
      );
    case 'move':
      return (
        <>
          <path d="M12 3v18M3 12h18" />
          <path d="M12 3l-2.5 2.5M12 3l2.5 2.5M12 21l-2.5-2.5M12 21l2.5-2.5M3 12l2.5-2.5M3 12l2.5 2.5M21 12l-2.5-2.5M21 12l-2.5 2.5" />
        </>
      );
    case 'ruler':
      return (
        <>
          <path d="M3 17L17 3l4 4L7 21l-4-4Z" />
          <path d="M7.5 12.5l2 2M11 9l2 2M14.5 5.5l2 2" />
        </>
      );
    case 'angle':
      return (
        <>
          <path d="M5 19L19 5M5 19h14" />
          <path d="M11 19A6 6 0 0 0 9.2 14.8" />
        </>
      );
    case 'ellipse':
      return (
        <>
          <ellipse cx="12" cy="12" rx="9" ry="6" />
          <circle cx="12" cy="12" r="1" fill="currentColor" stroke="none" />
        </>
      );
    case 'rect':
      return <rect x="4" y="6" width="16" height="12" rx="1.5" />;
    case 'pin':
      return (
        <>
          <path d="M12 21s-6.5-5.5-6.5-10.5a6.5 6.5 0 1 1 13 0C18.5 15.5 12 21 12 21Z" />
          <circle cx="12" cy="10.5" r="2.3" />
        </>
      );
    case 'text':
      return <path d="M6 5h12M12 5v14M9 19h6" />;
    case 'rotateCcw':
      return (
        <>
          <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
          <path d="M3 3v5h5" />
        </>
      );
    case 'rotateCw':
      return (
        <>
          <path d="M21 12a9 9 0 1 1-9-9 9.75 9.75 0 0 1 6.74 2.74L21 8" />
          <path d="M21 3v5h-5" />
        </>
      );
    case 'flipH':
      return (
        <>
          <path d="M12 3v18" strokeDasharray="2.5 2.5" />
          <path d="M10 8L4.5 12 10 16V8Z" fill="currentColor" stroke="none" />
          <path d="M14 8l5.5 4L14 16V8Z" fill="currentColor" stroke="none" />
        </>
      );
    case 'flipV':
      return (
        <>
          <path d="M3 12h18" strokeDasharray="2.5 2.5" />
          <path d="M8 10l4-5.5L16 10H8Z" fill="currentColor" stroke="none" />
          <path d="M8 14l4 5.5L16 14H8Z" fill="currentColor" stroke="none" />
        </>
      );
    case 'invert':
      return (
        <>
          <path d="M4 4h8v16H4z" fill="currentColor" stroke="none" />
          <rect x="4" y="4" width="16" height="16" rx="2" />
        </>
      );
    case 'close':
      return <path d="M6 6l12 12M18 6L6 18" />;
    case 'closeAll':
      return <path d="M3.5 4.5L9 10M9 4.5L3.5 10M15 14l5.5 5.5M20.5 14L15 19.5" />;
    case 'upload':
      return (
        <>
          <path d="M12 16V5M7 10l5-5 5 5" />
          <path d="M4 20h16" />
        </>
      );
    case 'folderUpload':
      return (
        <>
          <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z" />
          <path d="M12 18v-6M9.5 14.5L12 12l2.5 2.5" />
        </>
      );
    case 'monitor':
      return (
        <>
          <rect x="3" y="5" width="18" height="11" rx="1.5" />
          <path d="M9 21h6M12 16v5" />
        </>
      );
    case 'compare':
      // A4-12: split panel with a bold centre divider — the old twin
      // stroked rectangles were indistinguishable from the 1x2 layout
      // (two filled rectangles) at 16 px. The divider reads as a
      // comparison seam, not a layout grid.
      return (
        <>
          <rect x="3.5" y="5" width="6.5" height="14" rx="1" />
          <rect x="14" y="5" width="6.5" height="14" rx="1" />
          <path d="M12 5v14" strokeWidth={2.4} />
        </>
      );
    case 'arrowLeft':
      return <path d="M19 12H5M11 6l-6 6 6 6" />;
    case 'star':
      return (
        <path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8L3.5 9.7l5.9-.9L12 3.5Z" />
      );
    case 'download':
      return (
        <>
          <path d="M12 5v11M7 11l5 5 5-5" />
          <path d="M4 20h16" />
        </>
      );
    case 'undo':
      return (
        <>
          <path d="M9 14L4 9l5-5" />
          <path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
        </>
      );
    case 'redo':
      return (
        <>
          <path d="M15 14l5-5-5-5" />
          <path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13" />
        </>
      );
    case 'trash':
      return (
        <>
          <path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" />
        </>
      );
    case 'pencil':
      return (
        <>
          <path d="M17 3a2.8 2.8 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3Z" />
          <path d="M14.5 6.5l3 3" />
        </>
      );
    case 'sliders':
      return (
        <>
          <path d="M5 7h1.8M11.2 7H19M5 12h7.8M17.2 12H19M5 17h.8M10.2 17H19" />
          <circle cx="9" cy="7" r="2.2" />
          <circle cx="15" cy="12" r="2.2" />
          <circle cx="8" cy="17" r="2.2" />
        </>
      );
    case 'target':
      return (
        <>
          <circle cx="12" cy="12" r="8" />
          <circle cx="12" cy="12" r="4.5" />
          <circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none" />
        </>
      );
    case 'plusSquare':
      return (
        <>
          <rect x="4" y="4" width="16" height="16" rx="2" />
          <path d="M12 8v8M8 12h8" />
        </>
      );
    case 'brush':
      // A4-12: angled brush tip, not a paint roller. The handle runs
      // top-right to centre; the bristle head is a filled leaf
      // pointing down-left.
      return (
        <>
          <path d="M13.5 14.5L20 6" strokeWidth={2.4} />
          <path
            d="M9.5 12.5L4 20l7.5-1.5L13 13l-3.5-.5Z"
            fill="currentColor"
            stroke="none"
          />
        </>
      );
    case 'eraser':
      return (
        <>
          <path d="m7 21-4.3-4.3c-1-1-1-2.5 0-3.4l9.6-9.6c1-1 2.5-1 3.4 0l5.6 5.6c1 1 1 2.5 0 3.4L13 21" />
          <path d="M22 21H7" />
          <path d="m5 11 9 9" />
        </>
      );
    case 'pinPlus':
      return (
        <>
          <path d="M12 21s-6.5-5.5-6.5-10.5a6.5 6.5 0 1 1 13 0C18.5 15.5 12 21 12 21Z" />
          <path d="M10.5 10.5h3M12 9v3" />
        </>
      );
    case 'swap':
      // A4-12: landmark-pair glyph for compute-transform
      // (registration): two landmark crosses joined by a dashed link.
      // The old generic up/down arrows said nothing about transforms.
      return (
        <>
          <path d="M6.5 4v5M4 6.5h5" />
          <path d="M17.5 15v5M15 17.5h5" />
          <path d="M9.5 9.5l5 5" strokeDasharray="2 2" />
        </>
      );
    case 'layers':
      return (
        <>
          <path d="M12 3l9 5-9 5-9-5 9-5Z" />
          <path d="M3.5 12.5L12 17l8.5-4.5M3.5 16.5L12 21l8.5-4.5" />
        </>
      );
    case 'doc':
      return (
        <>
          <path d="M6 3h8l4 4v14H6V3Z" />
          <path d="M14 3v4h4" />
          <path d="M9 12h6M9 16h6" />
        </>
      );
    case 'chevronLeft':
      return <path d="M15 5l-7 7 7 7" />;
    case 'chevronRight':
      return <path d="M9 5l7 7-7 7" />;
    case 'sun':
      return (
        <>
          <circle cx="12" cy="12" r="4" />
          <path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5 5l1.4 1.4M17.6 17.6L19 19M19 5l-1.4 1.4M6.4 17.6L5 19" />
        </>
      );
    case 'refresh':
      return (
        <>
          <path d="M21 12a9 9 0 1 1-2.64-6.36L21 8" />
          <path d="M21 3v5h-5" />
        </>
      );
    case 'probe':
      return (
        <>
          <circle cx="12" cy="12" r="6" />
          <path d="M12 2.5v4M12 17.5v4M2.5 12h4M17.5 12h4" />
          <circle cx="12" cy="12" r="1.3" fill="currentColor" stroke="none" />
        </>
      );
    case 'magnify':
      return (
        <>
          <circle cx="10.5" cy="10.5" r="7" />
          <path d="M16 16l5 5" />
          <path d="M8.5 10.5h4M10.5 8.5v4" />
        </>
      );
    case 'cobb':
      return (
        <>
          <path d="M4 7l16-3" />
          <path d="M4 17l16 3" />
          <path d="M10 12h4" strokeDasharray="2 2" />
        </>
      );
    case 'bidirectional':
      return (
        <>
          <path d="M4 17L17 4" />
          <path d="M8 8l8 8" />
          <circle cx="4" cy="17" r="1.2" fill="currentColor" stroke="none" />
          <circle cx="17" cy="4" r="1.2" fill="currentColor" stroke="none" />
        </>
      );
    case 'polygon':
      return <polygon points="6,5 18,4 20,14 11,20 4,13" />;
    case 'freehand':
      return (
        <>
          <path d="M5 14c1-6 6-9 11-7 4 1.6 5 7 1 10-3.5 2.6-10 3-12-3Z" />
        </>
      );
    case 'maximize':
      return (
        <>
          <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />
        </>
      );
    case 'minimize':
      return (
        <>
          <path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" />
        </>
      );
    default:
      return null;
  }
}

const FILLED: IconName[] = [
  'layout1x1',
  'layout1x2',
  'layout2x1',
  'layout2x2',
  'layout2x3',
  'layout3x3',
  'play',
  'pause',
  'starFilled',
];

/**
 * Shared icon. Always aria-hidden — the button's accessible name comes
 * from its text (or an explicit aria-label at the call site).
 */
export default function Icon({ name, size = 16, className }: IconProps) {
  const filled = FILLED.includes(name);
  return (
    <span className={`icon${className ? ` ${className}` : ''}`} aria-hidden="true">
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill={filled ? 'currentColor' : 'none'}
        stroke={filled ? 'none' : 'currentColor'}
        strokeWidth={1.8}
        strokeLinecap="round"
        strokeLinejoin="round"
        focusable="false"
      >
        {filled ? <Filled name={name} /> : <Stroked name={name} />}
      </svg>
    </span>
  );
}
