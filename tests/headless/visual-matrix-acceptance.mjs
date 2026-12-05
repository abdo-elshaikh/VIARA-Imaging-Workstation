export const SCENARIO_METADATA = {
  mpr_baseline: { expectedMode: 'mpr' },
  oblique_open: { expectedMode: 'mpr' },
  oblique_closed: { expectedMode: 'mpr' },
  '3d_open': { expectedMode: 'mpr' },
  '3d_closed': { expectedMode: 'mpr' },
  window_resized: { expectedMode: 'mpr' },
  sidebar_collapsed: { expectedMode: 'mpr' },
  sidebar_expanded: { expectedMode: 'mpr' },
  flip_rotate_oblique: { expectedMode: 'mpr' },
  stack_baseline: { expectedMode: 'stack' },
  fullscreen_stack: { expectedMode: 'stack' },
};

export function resolveScenarioId(row) {
  if (row.scenarioId && typeof row.scenarioId === 'string') {
    return row.scenarioId;
  }
  const s = String(row.scenario || '');
  const idx = s.lastIndexOf(':');
  return idx >= 0 ? s.slice(idx + 1) : s;
}

export function getExpectedMode(rowOrScenario) {
  const id = typeof rowOrScenario === 'string'
    ? resolveScenarioId({ scenario: rowOrScenario })
    : resolveScenarioId(rowOrScenario);
  return SCENARIO_METADATA[id]?.expectedMode ?? 'unknown';
}

export function evaluateOrientationChecks(orientationChecks, expectedMode) {
  if (!Array.isArray(orientationChecks) || orientationChecks.length === 0) {
    return false;
  }
  if (!orientationChecks.every((o) => o && o.ok === true)) {
    return false;
  }
  if (expectedMode === 'mpr') {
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
  return true;
}

export function evaluateVisualRow(row) {
  const {
    mprMetrics = [],
    collisionCount,
    orientationChecks = [],
    consoleErrorCount,
  } = row;

  const expectedMode = getExpectedMode(row);
  if (expectedMode === 'unknown') {
    return { ok: false, orientOk: false, expectedMode: 'unknown' };
  }

  // Fail closed if required error/collision counts are missing
  if (
    typeof consoleErrorCount !== 'number' ||
    !Number.isFinite(consoleErrorCount) ||
    typeof collisionCount !== 'number' ||
    !Number.isFinite(collisionCount)
  ) {
    return { ok: false, orientOk: false, expectedMode };
  }

  const orientOk = evaluateOrientationChecks(orientationChecks, expectedMode);
  const noErrors = consoleErrorCount === 0 && collisionCount === 0;

  if (expectedMode === 'stack') {
    return {
      ok: noErrors && orientOk,
      orientOk,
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
    return { ok: false, orientOk, expectedMode };
  }

  const allPlanesOk = mprMetrics.every(
    (pm) =>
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
