import assert from 'node:assert/strict';

function evaluateMprCheck({ scenario, mprMetrics, collisionCount, orientationChecks }) {
  const orientOk = Array.isArray(orientationChecks) && orientationChecks.length > 0
    ? orientationChecks.every((o) => o.ok === true)
    : false;
  if (!mprMetrics || mprMetrics.length === 0) {
    const isMprScenario = String(scenario).includes('mpr');
    return !isMprScenario && collisionCount === 0 && orientOk;
  }
  if (String(scenario).includes('mpr') && mprMetrics.length < 3) {
    return false;
  }
  return mprMetrics.every((pm) => {
    const ratioOk =
      pm.backingMatch === true &&
      pm.backingRatioDiff <= 0.02 &&
      typeof pm.worldCircleAspect === 'number' &&
      Number.isFinite(pm.worldCircleAspect) &&
      Math.abs(pm.worldCircleAspect - 1.0) <= 0.02;
    return ratioOk && collisionCount === 0 && orientOk;
  });
}

const validPm = (plane) => ({
  plane,
  backingMatch: true,
  backingRatioDiff: 0.001,
  worldCircleAspect: 1.0,
});
const validOrient = [{ plane: 'axial', ok: true }, { plane: 'coronal', ok: true }, { plane: 'sagittal', ok: true }];

const results = [];
const runControl = (name, input, expectedPass) => {
  const actual = evaluateMprCheck(input);
  assert.equal(actual, expectedPass, `Control ${name} expected ${expectedPass}, got ${actual}`);
  results.push({ control: name, expected: expectedPass ? 'PASS' : 'FAIL', actual: actual ? 'PASS' : 'FAIL', verified: true });
};

// Positive baseline
runControl('positive_baseline', {
  scenario: 'mpr_baseline',
  mprMetrics: [validPm('axial'), validPm('coronal'), validPm('sagittal')],
  collisionCount: 0,
  orientationChecks: validOrient,
}, true);

// 7 Negative controls
runControl('neg_missing_viewport', {
  scenario: 'mpr_baseline',
  mprMetrics: [validPm('axial'), validPm('coronal')],
  collisionCount: 0,
  orientationChecks: validOrient,
}, false);

runControl('neg_failed_worldToCanvas', {
  scenario: 'mpr_baseline',
  mprMetrics: [validPm('axial'), { ...validPm('coronal'), worldCircleAspect: null }, validPm('sagittal')],
  collisionCount: 0,
  orientationChecks: validOrient,
}, false);

runControl('neg_invalid_physical_calibration', {
  scenario: 'mpr_baseline',
  mprMetrics: [validPm('axial'), { ...validPm('coronal'), worldCircleAspect: 1.45 }, validPm('sagittal')],
  collisionCount: 0,
  orientationChecks: validOrient,
}, false);

runControl('neg_stretched_canvas', {
  scenario: 'mpr_baseline',
  mprMetrics: [validPm('axial'), { ...validPm('coronal'), backingRatioDiff: 0.35 }, validPm('sagittal')],
  collisionCount: 0,
  orientationChecks: validOrient,
}, false);

runControl('neg_incorrect_backing_store', {
  scenario: 'mpr_baseline',
  mprMetrics: [validPm('axial'), { ...validPm('coronal'), backingMatch: false }, validPm('sagittal')],
  collisionCount: 0,
  orientationChecks: validOrient,
}, false);

runControl('neg_incorrect_orientation_marker', {
  scenario: 'mpr_baseline',
  mprMetrics: [validPm('axial'), validPm('coronal'), validPm('sagittal')],
  collisionCount: 0,
  orientationChecks: [{ plane: 'axial', ok: true }, { plane: 'coronal', ok: false }, { plane: 'sagittal', ok: true }],
}, false);

runControl('neg_overlay_collision', {
  scenario: 'mpr_baseline',
  mprMetrics: [validPm('axial'), validPm('coronal'), validPm('sagittal')],
  collisionCount: 2,
  orientationChecks: validOrient,
}, false);

console.log(JSON.stringify({ total: results.length, passed: results.length, results }, null, 2));
