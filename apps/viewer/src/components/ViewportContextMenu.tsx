/**
 * ViewportContextMenu.tsx — minimal viewport context menu (Wave 4, A4-07).
 *
 * Right-click used to fall through with no app response at all (no
 * onContextMenu handler anywhere in the app). This menu offers only
 * actions that already exist as toolbar actions — invert, flip,
 * rotate, reset view, window presets, clear measurements — so it
 * introduces no new behaviour, only a second way to reach it.
 *
 * - Positioned at the click point, clamped inside the viewport.
 * - Closes on Escape, on any outside click / right-click, or after
 *   an action is chosen.
 * - The menu is a plain fixed-position div (role="menu"); its
 *   backdrop swallows the outside click that dismisses it.
 */

import { useEffect } from 'react';
import { t, type UiLanguage } from '../lib/i18n';
import { WINDOW_PRESETS } from '../lib/windowing';

export type ContextMenuAction =
  | 'invert'
  | 'flipH'
  | 'flipV'
  | 'rotateCcw'
  | 'rotateCw'
  | 'resetView'
  | 'clearMeasurements'
  | `preset:${string}`;

export interface ViewportContextMenuProps {
  x: number;
  y: number;
  /** Invert is shown checked when the active viewport is inverted. */
  invertActive: boolean;
  onAction: (action: ContextMenuAction) => void;
  onClose: () => void;
  /** P2 (v0.2.0) — UI language; optional, defaults to English. */
  language?: UiLanguage;
}

const MENU_WIDTH = 240;
const MENU_HEIGHT = 380;

export default function ViewportContextMenu({
  x,
  y,
  invertActive,
  onAction,
  onClose,
  language = 'en',
}: ViewportContextMenuProps) {
  const lang: UiLanguage = language;
  const left = Math.max(8, Math.min(x, window.innerWidth - MENU_WIDTH - 8));
  const top = Math.max(8, Math.min(y, window.innerHeight - MENU_HEIGHT - 8));

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const item = (action: ContextMenuAction, label: string, checked = false) => (
    <button
      type="button"
      role="menuitem"
      onClick={() => {
        onAction(action);
        onClose();
      }}
    >
      <span>{checked ? '✓ ' : ''}{label}</span>
    </button>
  );

  return (
    <>
      <div
        className="context-menu-backdrop"
        onClick={onClose}
        onContextMenu={(e) => {
          e.preventDefault();
          onClose();
        }}
      />
      <div className="context-menu" role="menu" style={{ left, top }} data-testid="viewport-context-menu">
        <div className="context-menu-caption">{t(lang, 'ctxViewport')}</div>
        {item('invert', invertActive ? t(lang, 'ctxInvertOn') : t(lang, 'ctxInvert'), invertActive)}
        {item('flipH', t(lang, 'ctxFlipH'))}
        {item('flipV', t(lang, 'ctxFlipV'))}
        {item('rotateCcw', t(lang, 'ctxRotateCcw'))}
        {item('rotateCw', t(lang, 'ctxRotateCw'))}
        {item('resetView', t(lang, 'ctxResetView'))}
        {item('clearMeasurements', t(lang, 'ctxClearMeasures'))}
        <div className="context-menu-caption">{t(lang, 'ctxPreset')}</div>
        {WINDOW_PRESETS.map((p) => item(`preset:${p.name}`, `${p.name} (${p.windowWidth}/${p.windowCenter})`))}
      </div>
    </>
  );
}
