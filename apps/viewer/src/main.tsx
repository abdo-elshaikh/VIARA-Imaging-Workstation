// PERF-011: install the console filter FIRST (see
// lib/suppressKnownWarnings.ts) — dcmjs binds console.error at
// import time, so the filter must exist before any dcmjs import.
import './lib/suppressKnownWarnings';
// Three-mode phase (M2): import entryTiming FIRST so its module-init
// timestamp is as close to "script started" as this app can measure.
import './lib/entryTiming';
import { recordFirstPaint } from './lib/entryTiming';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import ErrorBoundary from './components/ErrorBoundary';
import { getLaunchUserId, recordAuditEvent, resolveAuditStore } from './lib/audit';
import './index.css';

// A5-03 — the shell error boundary: a render-time throw anywhere in
// the app shows an actionable fallback (try again / reload / close
// study) instead of unmounting the whole viewer to a blank page.
// The error is logged to the audit log, never silently swallowed.
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary
      label="the viewer"
      onError={(error) => {
        void recordAuditEvent(
          resolveAuditStore().adapter,
          'error',
          '',
          `Render error in the viewer shell: ${error.message}`,
          getLaunchUserId(),
        );
      }}
    >
      <App />
    </ErrorBoundary>
  </StrictMode>,
);

// First-paint may not have happened yet at this instant; recordFirstPaint
// keeps the first call's value and retries on later calls (App's ready
// effect calls it again), so an early empty read is harmless.
recordFirstPaint();
