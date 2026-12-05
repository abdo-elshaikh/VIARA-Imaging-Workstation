import assert from 'node:assert/strict';
import {
  EXPECTED_BIPED_ORIENTATION,
  evaluateVisualRow,
} from './visual-matrix-acceptance.mjs';

const validPm = (plane) => ({
  plane,
  viewportId: `viara-mpr-${plane}`,
  backingMatch: true,
  backingRatioDiff: 0.001,
  worldCircleAspect: 1.0,
});

const validMprOrient = () => [
  {
    plane: 'axial',
    viewportId: 'viara-mpr-axial',
    actual: { ...EXPECTED_BIPED_ORIENTATION.axial },
    expected: { ...EXPECTED_BIPED_ORIENTATION.axial },
    ok: true,
  },
  {
    plane: 'coronal',
    viewportId: 'viara-mpr-coronal',
    actual: { ...EXPECTED_BIPED_ORIENTATION.coronal },
    expected: { ...EXPECTED_BIPED_ORIENTATION.coronal },
    ok: true,
  },
  {
    plane: 'sagittal',
    viewportId: 'viara-mpr-sagittal',
    actual: { ...EXPECTED_BIPED_ORIENTATION.sagittal },
    expected: { ...EXPECTED_BIPED_ORIENTATION.sagittal },
    ok: true,
  },
];

const validStack2x2Metrics = () => ({
  mode: 'stack',
  slotCount: 4,
  occupiedCount: 1,
  emptyCount: 3,
  occupiedSlots: [
    {
      viewportId: 'viara-slot-0',
      backingMatch: true,
      backingRatioDiff: 0.001,
    },
  ],
});

const validStackOrient = () => [
  {
    plane: 'stack',
    viewportId: 'viara-slot-0',
    actual: { ...EXPECTED_BIPED_ORIENTATION.stack },
    expected: { ...EXPECTED_BIPED_ORIENTATION.stack },
    ok: true,
  },
];

const results = [];
const runControl = (name, input, expectedPass) => {
  const { ok } = evaluateVisualRow({ consoleErrorCount: 0, ...input });
  assert.equal(ok, expectedPass, `Control ${name} expected ${expectedPass}, got ${ok}`);
  results.push({
    control: name,
    expected: expectedPass ? 'PASS' : 'FAIL',
    actual: ok ? 'PASS' : 'FAIL',
    verified: true,
  });
};

// Positive controls
runControl('positive_mpr_baseline_biped', {
  scenario: '1280x720_dpr1_en_iso:mpr_baseline',
  scenarioId: 'mpr_baseline',
  mprMetrics: [validPm('axial'), validPm('coronal'), validPm('sagittal')],
  collisionCount: 0,
  orientationChecks: validMprOrient(),
}, true);

runControl('positive_stack_2x2_narrow', {
  scenario: '1280x720_dpr1_en_iso:stack_2x2_narrow',
  scenarioId: 'stack_2x2_narrow',
  mprMetrics: [],
  stackMetrics: validStack2x2Metrics(),
  collisionCount: 0,
  orientationChecks: validStackOrient(),
}, true);

// Negative controls — MPR & Scenario classification
runControl('neg_missing_all_mpr_in_oblique_open', {
  scenario: '1280x720_dpr1_en_iso:oblique_open',
  scenarioId: 'oblique_open',
  mprMetrics: [],
  collisionCount: 0,
  orientationChecks: validMprOrient(),
}, false);

runControl('neg_missing_one_mpr_viewport', {
  scenario: 'mpr_baseline',
  mprMetrics: [validPm('axial'), validPm('coronal')],
  collisionCount: 0,
  orientationChecks: validMprOrient(),
}, false);

runControl('neg_duplicate_viewport_identity', {
  scenario: 'mpr_baseline',
  mprMetrics: [validPm('axial'), validPm('axial'), validPm('sagittal')],
  collisionCount: 0,
  orientationChecks: validMprOrient(),
}, false);

runControl('neg_wrong_viewport_id', {
  scenario: 'mpr_baseline',
  mprMetrics: [validPm('axial'), { ...validPm('coronal'), viewportId: 'wrong-id' }, validPm('sagittal')],
  collisionCount: 0,
  orientationChecks: validMprOrient(),
}, false);

// Negative controls — 4-edge BIPED orientation
runControl('neg_coronal_si_instead_of_hf', {
  scenario: 'mpr_baseline',
  mprMetrics: [validPm('axial'), validPm('coronal'), validPm('sagittal')],
  collisionCount: 0,
  orientationChecks: [
    validMprOrient()[0],
    {
      plane: 'coronal',
      viewportId: 'viara-mpr-coronal',
      actual: { top: 'S', bottom: 'I', left: 'R', right: 'L' },
      expected: { ...EXPECTED_BIPED_ORIENTATION.coronal },
      ok: false,
    },
    validMprOrient()[2],
  ],
}, false);

runControl('neg_forged_ok_true_with_mirrored_lr', {
  scenario: 'mpr_baseline',
  mprMetrics: [validPm('axial'), validPm('coronal'), validPm('sagittal')],
  collisionCount: 0,
  orientationChecks: [
    {
      plane: 'axial',
      viewportId: 'viara-mpr-axial',
      actual: { top: 'A', bottom: 'P', left: 'L', right: 'R' },
      expected: { ...EXPECTED_BIPED_ORIENTATION.axial },
      ok: true, // forged! must still fail
    },
    validMprOrient()[1],
    validMprOrient()[2],
  ],
}, false);

runControl('neg_missing_bottom_right_edges', {
  scenario: 'mpr_baseline',
  mprMetrics: [validPm('axial'), validPm('coronal'), validPm('sagittal')],
  collisionCount: 0,
  orientationChecks: [
    { plane: 'axial', viewportId: 'viara-mpr-axial', actual: { top: 'A', left: 'R' }, expected: EXPECTED_BIPED_ORIENTATION.axial, ok: true },
    validMprOrient()[1],
    validMprOrient()[2],
  ],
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

// Negative controls — Stack 2x2
runControl('neg_stack_2x2_missing_stack_metrics', {
  scenario: '1280x720_dpr1_en_iso:stack_2x2_narrow',
  scenarioId: 'stack_2x2_narrow',
  mprMetrics: [],
  stackMetrics: null,
  collisionCount: 0,
  orientationChecks: validStackOrient(),
}, false);

runControl('neg_stack_2x2_wrong_slot_count', {
  scenario: '1280x720_dpr1_en_iso:stack_2x2_narrow',
  scenarioId: 'stack_2x2_narrow',
  mprMetrics: [],
  stackMetrics: { ...validStack2x2Metrics(), slotCount: 1, emptyCount: 0 },
  collisionCount: 0,
  orientationChecks: validStackOrient(),
}, false);

// Negative controls — Geometry, Backing Store, Collisions, Errors
runControl('neg_failed_worldToCanvas', {
  scenario: 'mpr_baseline',
  mprMetrics: [validPm('axial'), { ...validPm('coronal'), worldCircleAspect: null }, validPm('sagittal')],
  collisionCount: 0,
  orientationChecks: validMprOrient(),
}, false);

runControl('neg_invalid_calibration', {
  scenario: 'mpr_baseline',
  mprMetrics: [validPm('axial'), { ...validPm('coronal'), worldCircleAspect: 1.45 }, validPm('sagittal')],
  collisionCount: 0,
  orientationChecks: validMprOrient(),
}, false);

runControl('neg_wrong_canvas_dimensions', {
  scenario: 'mpr_baseline',
  mprMetrics: [validPm('axial'), { ...validPm('coronal'), backingMatch: false }, validPm('sagittal')],
  collisionCount: 0,
  orientationChecks: validMprOrient(),
}, false);

runControl('neg_stretched_phantom', {
  scenario: 'mpr_baseline',
  mprMetrics: [validPm('axial'), { ...validPm('coronal'), backingRatioDiff: 0.35 }, validPm('sagittal')],
  collisionCount: 0,
  orientationChecks: validMprOrient(),
}, false);

runControl('neg_overlay_collision', {
  scenario: 'mpr_baseline',
  mprMetrics: [validPm('axial'), validPm('coronal'), validPm('sagittal')],
  collisionCount: 2,
  orientationChecks: validMprOrient(),
}, false);

runControl('neg_console_errors', {
  scenario: 'mpr_baseline',
  mprMetrics: [validPm('axial'), validPm('coronal'), validPm('sagittal')],
  collisionCount: 0,
  orientationChecks: validMprOrient(),
  consoleErrorCount: 1,
}, false);

runControl('neg_prefixed_oblique_missing_mpr', {
  scenario: '1280x720_dpr1_en_iso:oblique_open',
  mprMetrics: [],
  collisionCount: 0,
  orientationChecks: validStackOrient(),
}, false);

runControl('neg_prefixed_oblique_invalid_backing_null_aspect', {
  scenario: '1280x720_dpr1_en_iso:oblique_open',
  mprMetrics: [validPm('axial'), { plane: 'coronal', viewportId: 'viara-mpr-coronal', backingMatch: false, backingRatioDiff: 0.5, worldCircleAspect: null }, validPm('sagittal')],
  collisionCount: 0,
  orientationChecks: validStackOrient(),
}, false);

runControl('neg_mpr_with_only_one_unrelated_orient', {
  scenario: 'mpr_baseline',
  mprMetrics: [validPm('axial'), validPm('coronal'), validPm('sagittal')],
  collisionCount: 0,
  orientationChecks: validStackOrient(),
}, false);

runControl('neg_unknown_scenario', {
  scenario: '1280x720_dpr1_en_iso:unrecognized_mode',
  mprMetrics: [validPm('axial'), validPm('coronal'), validPm('sagittal')],
  collisionCount: 0,
  orientationChecks: validMprOrient(),
}, false);

runControl('neg_missing_console_error_count', {
  scenario: 'mpr_baseline',
  mprMetrics: [validPm('axial'), validPm('coronal'), validPm('sagittal')],
  collisionCount: 0,
  orientationChecks: validMprOrient(),
  consoleErrorCount: undefined,
}, false);

runControl('neg_forged_matching_invalid_actual_and_expected', {
  scenario: 'mpr_baseline',
  mprMetrics: [validPm('axial'), validPm('coronal'), validPm('sagittal')],
  collisionCount: 0,
  orientationChecks: [
    {
      plane: 'axial',
      viewportId: 'viara-mpr-axial',
      actual: { top: 'X', bottom: 'Y', left: 'Z', right: 'W' },
      expected: { top: 'X', bottom: 'Y', left: 'Z', right: 'W' },
      ok: true,
    },
    validMprOrient()[1],
    validMprOrient()[2],
  ],
}, false);

runControl('neg_mismatched_orientation_viewport_id', {
  scenario: 'mpr_baseline',
  mprMetrics: [validPm('axial'), validPm('coronal'), validPm('sagittal')],
  collisionCount: 0,
  orientationChecks: [
    { ...validMprOrient()[0], viewportId: 'viara-mpr-coronal' },
    validMprOrient()[1],
    validMprOrient()[2],
  ],
}, false);

console.log(JSON.stringify({ total: results.length, passed: results.length, results }, null, 2));
