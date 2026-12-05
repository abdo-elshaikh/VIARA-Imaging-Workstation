export const MPR_SCENARIOS = new Set([
  'mpr_baseline',
  'oblique_open',
  'oblique_closed',
  '3d_open',
  '3d_closed',
  'window_resized',
]);

export function getExpectedMode(scenario) {
  return MPR_SCENARIOS.has(String(scenario)) ? 'mpr' : 'stack';
}

export function evaluateOrientationChecks(orientationChecks) {
  if (!Array.isArray(orientationChecks) || orientationChecks.length === 0) {
    return false;
  }
  return orientationChecks.every((o) => o && o.ok === true);
}

export function evaluateVisualRow(row) {
  const {
    scenario,
    mprMetrics = [],
    collisionCount = 0,
    orientationChecks = [],
    consoleErrorCount = 0,
  } = row;

  const expectedMode = getExpectedMode(scenario);
  const orientOk = evaluateOrientationChecks(orientationChecks);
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
