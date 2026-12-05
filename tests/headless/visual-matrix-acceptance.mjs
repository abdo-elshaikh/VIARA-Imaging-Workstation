/**
 * Shared fail-closed visual matrix acceptance logic.
 * Imported directly by BOTH:
 *   - tests/headless/v021-wave3-visual-matrix.mjs (live browser verifier)
 *   - tests/headless/v021-wave3b-negative-controls.mjs (negative-control suite)
 *
 * Anatomical orientation convention: DICOM PS3.3 C.7.6.1.1.1 BIPED (A/P/R/L/H/F)
 * for conventional LPS-aligned MPR & axial Stack camera views.
 */

export const EXPECTED_BIPED_ORIENTATION = {
  axial: { top: 'A', bottom: 'P', left: 'R', right: 'L' },
  coronal: { top: 'H', bottom: 'F', left: 'R', right: 'L' },
  sagittal: { top: 'H', bottom: 'F', left: 'A', right: 'P' },
  stack: { top: 'A', bottom: 'P', left: 'R', right: 'L' },
};

export const SCENARIO_METADATA = {
  mpr_baseline: { expectedMode: 'mpr', expectedPlanes: ['axial', 'coronal', 'sagittal'] },
  oblique_open: { expectedMode: 'mpr', expectedPlanes: ['axial', 'coronal', 'sagittal'] },
  oblique_closed: { expectedMode: 'mpr', expectedPlanes: ['axial', 'coronal', 'sagittal'] },
  '3d_open': { expectedMode: 'mpr', expectedPlanes: ['axial', 'coronal', 'sagittal'] },
  '3d_closed': { expectedMode: 'mpr', expectedPlanes: ['axial', 'coronal', 'sagittal'] },
  window_resized: { expectedMode: 'mpr', expectedPlanes: ['axial', 'coronal', 'sagittal'] },
  sidebar_collapsed: { expectedMode: 'mpr', expectedPlanes: ['axial', 'coronal', 'sagittal'] },
  sidebar_expanded: { expectedMode: 'mpr', expectedPlanes: ['axial', 'coronal', 'sagittal'] },
  flip_rotate_oblique: { expectedMode: 'mpr', expectedPlanes: ['axial', 'coronal', 'sagittal'] },
  asymmetric_mpr: { expectedMode: 'mpr', expectedPlanes: ['axial', 'coronal', 'sagittal'] },
  stack_baseline: { expectedMode: 'stack', expectedLayout: '1x1', expectedSlotCount: 1, minOccupiedSlots: 1 },
  fullscreen_stack: { expectedMode: 'stack', expectedLayout: '1x1', expectedSlotCount: 1, minOccupiedSlots: 1 },
  stack_2x2_narrow: { expectedMode: 'stack', expectedLayout: '2x2', expectedSlotCount: 4, minOccupiedSlots: 1 },
};

export function resolveScenarioId(row) {
  if (row && typeof row.scenarioId === 'string' && row.scenarioId.length > 0) {
    return row.scenarioId;
  }
  const s = String(row?.scenario || '');
  const idx = s.lastIndexOf(':');
  return idx >= 0 ? s.slice(idx + 1) : s;
}

export function getScenarioMetadata(rowOrScenario) {
  const id = typeof rowOrScenario === 'string'
    ? resolveScenarioId({ scenario: rowOrScenario })
    : resolveScenarioId(rowOrScenario);
  return SCENARIO_METADATA[id] ?? null;
}

export function getExpectedMode(rowOrScenario) {
  return getScenarioMetadata(rowOrScenario)?.expectedMode ?? 'unknown';
}

function fourEdgeMatches(o, expectedMode) {
  if (!o || o.ok !== true) return false;
  if (!o.actual || !o.expected) return false;
  // Derive expected orientation strictly from trusted fixture metadata — never
  // trust collector-supplied matching invalid actual/expected labels.
  const trustedExpected = EXPECTED_BIPED_ORIENTATION[o.plane];
  if (!trustedExpected) return false;
  if (expectedMode === 'mpr') {
    if (o.viewportId !== `viara-mpr-${o.plane}`) return false;
  } else if (typeof o.viewportId !== 'string' || o.viewportId.length === 0) {
    return false;
  }
  for (const edge of ['top', 'bottom', 'left', 'right']) {
    const expVal = trustedExpected[edge];
    if (o.expected[edge] !== expVal) return false;
    if (o.actual[edge] !== expVal) return false;
  }
  return true;
}

export function evaluateOrientationChecks(orientationChecks, meta, stackMetrics) {
  if (!Array.isArray(orientationChecks) || orientationChecks.length === 0) {
    return false;
  }
  if (!orientationChecks.every((o) => fourEdgeMatches(o, meta.expectedMode))) {
    return false;
  }
  if (meta.expectedMode === 'mpr') {
    const planes = orientationChecks.map((o) => o.plane);
    const unique = new Set(planes);
    return (
      planes.length === 3 &&
      unique.size === 3 &&
      unique.has('axial') &&
      unique.has('coronal') &&
      unique.has('sagittal')
    );
  }
  if (meta.expectedMode === 'stack') {
    if (!stackMetrics || typeof stackMetrics.occupiedCount !== 'number') {
      return false;
    }
    if (orientationChecks.length !== stackMetrics.occupiedCount) {
      return false;
    }
    const occupiedIds = new Set((stackMetrics.occupiedSlots || []).map((s) => s.viewportId));
    const checkedIds = new Set(orientationChecks.map((o) => o.viewportId));
    if (occupiedIds.size !== stackMetrics.occupiedCount || checkedIds.size !== stackMetrics.occupiedCount) {
      return false;
    }
    for (const id of occupiedIds) {
      if (!checkedIds.has(id)) return false;
    }
    return true;
  }
  return false;
}

export function evaluateStackMetrics(stackMetrics, meta) {
  if (!stackMetrics || typeof stackMetrics !== 'object') return false;
  if (stackMetrics.mode !== 'stack') return false;
  if (meta.expectedSlotCount && stackMetrics.slotCount !== meta.expectedSlotCount) return false;
  const occupiedCount = stackMetrics.occupiedCount;
  const emptyCount = stackMetrics.emptyCount;
  if (typeof occupiedCount !== 'number' || typeof emptyCount !== 'number') return false;
  if (occupiedCount < (meta.minOccupiedSlots ?? 1)) return false;
  if (occupiedCount + emptyCount !== stackMetrics.slotCount) return false;
  if (!Array.isArray(stackMetrics.occupiedSlots) || stackMetrics.occupiedSlots.length !== occupiedCount) {
    return false;
  }
  const seenIds = new Set();
  for (const s of stackMetrics.occupiedSlots) {
    if (!s || typeof s.viewportId !== 'string' || s.viewportId.length === 0) return false;
    if (seenIds.has(s.viewportId)) return false;
    seenIds.add(s.viewportId);
    if (s.backingMatch !== true) return false;
    if (typeof s.backingRatioDiff !== 'number' || !Number.isFinite(s.backingRatioDiff) || s.backingRatioDiff > 0.02) {
      return false;
    }
  }
  return true;
}

export function evaluateVisualRow(row) {
  const {
    mprMetrics = [],
    stackMetrics = null,
    collisionCount,
    orientationChecks = [],
    consoleErrorCount,
  } = row;

  const meta = getScenarioMetadata(row);
  if (!meta) {
    return { ok: false, orientOk: false, expectedMode: 'unknown', reason: 'unknown_scenario' };
  }
  const expectedMode = meta.expectedMode;

  // Fail closed if required error/collision counts are missing
  if (
    typeof consoleErrorCount !== 'number' ||
    !Number.isFinite(consoleErrorCount) ||
    typeof collisionCount !== 'number' ||
    !Number.isFinite(collisionCount)
  ) {
    return { ok: false, orientOk: false, expectedMode, reason: 'missing_required_counts' };
  }

  const orientOk = evaluateOrientationChecks(orientationChecks, meta, stackMetrics);
  const noErrors = consoleErrorCount === 0 && collisionCount === 0;

  if (expectedMode === 'stack') {
    const stackOk = evaluateStackMetrics(stackMetrics, meta);
    return {
      ok: noErrors && orientOk && stackOk,
      orientOk,
      stackOk,
      expectedMode,
    };
  }

  // MPR mode: require exact 3 distinct planes: axial, coronal, sagittal
  const planes = mprMetrics.map((m) => m.plane);
  const uniquePlanes = new Set(planes);
  const hasExact3Planes =
    mprMetrics.length === 3 &&
    uniquePlanes.size === 3 &&
    uniquePlanes.has('axial') &&
    uniquePlanes.has('coronal') &&
    uniquePlanes.has('sagittal');

  if (!hasExact3Planes) {
    return { ok: false, orientOk, expectedMode, reason: 'missing_or_duplicate_mpr_planes' };
  }

  const allPlanesOk = mprMetrics.every(
    (pm) =>
      typeof pm.viewportId === 'string' &&
      pm.viewportId === `viara-mpr-${pm.plane}` &&
      pm.backingMatch === true &&
      typeof pm.backingRatioDiff === 'number' &&
      Number.isFinite(pm.backingRatioDiff) &&
      pm.backingRatioDiff <= 0.02 &&
      typeof pm.worldCircleAspect === 'number' &&
      Number.isFinite(pm.worldCircleAspect) &&
      Math.abs(pm.worldCircleAspect - 1.0) <= 0.02,
  );

  return {
    ok: noErrors && orientOk && allPlanesOk,
    orientOk,
    expectedMode,
  };
}
