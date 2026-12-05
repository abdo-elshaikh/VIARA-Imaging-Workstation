import assert from 'node:assert/strict';
import { evaluateVisualRow } from './visual-matrix-acceptance.mjs';

const validPm = (plane) => ({
  plane,
  backingMatch: true,
  backingRatioDiff: 0.001,
  worldCircleAspect: 1.0,
});
const validOrient = [
  { plane: 'axial', ok: true },
  { plane: 'coronal', ok: true },
  { plane: 'sagittal', ok: true },
];

const results = [];
const runControl = (name, input, expectedPass) => {
  const { ok } = evaluateVisualRow({ consoleErrorCount: 0, ...input });
  assert.equal(ok, expectedPass, `Control ${name} expected ${expectedPass}, got ${ok}`);
  results.push({ control: name, expected: expectedPass ? 'PASS' : 'FAIL', actual: ok ? 'PASS' : 'FAIL', verified: true });
};

runControl('positive_mpr_baseline', {
  scenario: 'mpr_baseline',
  mprMetrics: [validPm('axial'), validPm('coronal'), validPm('sagittal')],
  collisionCount: 0,
  orientationChecks: validOrient,
}, true);

runControl('neg_missing_all_mpr_in_oblique_open', {
  scenario: 'oblique_open',
  mprMetrics: [],
  collisionCount: 0,
  orientationChecks: validOrient,
}, false);

runControl('neg_missing_one_mpr_viewport', {
  scenario: 'mpr_baseline',
  mprMetrics: [validPm('axial'), validPm('coronal')],
  collisionCount: 0,
  orientationChecks: validOrient,
}, false);

runControl('neg_duplicate_viewport_identity', {
  scenario: 'mpr_baseline',
  mprMetrics: [validPm('axial'), validPm('axial'), validPm('sagittal')],
  collisionCount: 0,
  orientationChecks: validOrient,
}, false);

runControl('neg_incorrect_anatomical_marker', {
  scenario: 'mpr_baseline',
  mprMetrics: [validPm('axial'), validPm('coronal'), validPm('sagittal')],
  collisionCount: 0,
  orientationChecks: [{ plane: 'axial', ok: true }, { plane: 'coronal', ok: false }, { plane: 'sagittal', ok: true }],
}, false);

runControl('neg_missing_orientation_checks', {
  scenario: 'mpr_baseline',
  mprMetrics: [validPm('axial'), validPm('coronal'), validPm('sagittal')],
  collisionCount: 0,
  orientationChecks: [],
}, false);

runControl('neg_undefined_orientation_ok', {
  scenario: 'mpr_baseline',
  mprMetrics: [validPm('axial'), validPm('coronal'), validPm('sagittal')],
  collisionCount: 0,
  orientationChecks: [{ top: 'A', left: 'R' }],
}, false);

runControl('neg_failed_worldToCanvas', {
  scenario: 'mpr_baseline',
  mprMetrics: [validPm('axial'), { ...validPm('coronal'), worldCircleAspect: null }, validPm('sagittal')],
  collisionCount: 0,
  orientationChecks: validOrient,
}, false);

runControl('neg_invalid_calibration', {
  scenario: 'mpr_baseline',
  mprMetrics: [validPm('axial'), { ...validPm('coronal'), worldCircleAspect: 1.45 }, validPm('sagittal')],
  collisionCount: 0,
  orientationChecks: validOrient,
}, false);

runControl('neg_wrong_canvas_dimensions', {
  scenario: 'mpr_baseline',
  mprMetrics: [validPm('axial'), { ...validPm('coronal'), backingMatch: false }, validPm('sagittal')],
  collisionCount: 0,
  orientationChecks: validOrient,
}, false);

runControl('neg_stretched_phantom', {
  scenario: 'mpr_baseline',
  mprMetrics: [validPm('axial'), { ...validPm('coronal'), backingRatioDiff: 0.35 }, validPm('sagittal')],
  collisionCount: 0,
  orientationChecks: validOrient,
}, false);

runControl('neg_overlay_collision', {
  scenario: 'mpr_baseline',
  mprMetrics: [validPm('axial'), validPm('coronal'), validPm('sagittal')],
  collisionCount: 2,
  orientationChecks: validOrient,
}, false);

runControl('neg_console_errors', {
  scenario: 'mpr_baseline',
  mprMetrics: [validPm('axial'), validPm('coronal'), validPm('sagittal')],
  collisionCount: 0,
  orientationChecks: validOrient,
  consoleErrorCount: 1,
}, false);

runControl('neg_prefixed_oblique_missing_mpr', {
  scenario: '1280x720_dpr1_en_iso:oblique_open',
  mprMetrics: [],
  collisionCount: 0,
  orientationChecks: [{ plane: 'stack', ok: true }],
}, false);

runControl('neg_prefixed_oblique_invalid_backing_null_aspect', {
  scenario: '1280x720_dpr1_en_iso:oblique_open',
  mprMetrics: [validPm('axial'), { plane: 'coronal', backingMatch: false, backingRatioDiff: 0.5, worldCircleAspect: null }, validPm('sagittal')],
  collisionCount: 0,
  orientationChecks: [{ plane: 'stack', ok: true }],
}, false);

runControl('neg_mpr_with_only_one_unrelated_orient', {
  scenario: 'mpr_baseline',
  mprMetrics: [validPm('axial'), validPm('coronal'), validPm('sagittal')],
  collisionCount: 0,
  orientationChecks: [{ plane: 'stack', ok: true }],
}, false);

runControl('neg_unknown_scenario', {
  scenario: '1280x720_dpr1_en_iso:unrecognized_mode',
  mprMetrics: [validPm('axial'), validPm('coronal'), validPm('sagittal')],
  collisionCount: 0,
  orientationChecks: validOrient,
}, false);

runControl('neg_missing_console_error_count', {
  scenario: 'mpr_baseline',
  mprMetrics: [validPm('axial'), validPm('coronal'), validPm('sagittal')],
  collisionCount: 0,
  orientationChecks: validOrient,
  consoleErrorCount: undefined,
}, false);

console.log(JSON.stringify({ total: results.length, passed: results.length, results }, null, 2));
