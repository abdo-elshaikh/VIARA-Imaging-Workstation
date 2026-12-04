import test from 'node:test';
import assert from 'node:assert/strict';
import {
  compareLatencyWindow,
  evaluateSoakAcceptance,
  summarizeLatencies,
} from './v021-soak-acceptance.mjs';

const passingInput = {
  configuredDurationSeconds: 1800,
  elapsedSeconds: 1800.1,
  pageErrorCount: 0,
  consoleErrorCount: 0,
  runtimeImageLoadFailureCount: 0,
  runtimeFailureEventCount: 0,
  workerFailureCount: 0,
  criticalEvidenceWriteErrors: 0,
  pendingRequestCount: 0,
  droppedPendingRequests: 0,
  pendingDecoderJobCount: 0,
  allCleanCloses: true,
  completedLoops: 20,
  imageReadinessVerifiedLoops: 20,
  droppedPerformanceSamples: 0,
  steadyStateSlopeMbPerLoop: 0.01,
  mprEnabled: true,
  mprWaitsForReady: true,
};

test('accepts a run only when every stated qualification gate passes', () => {
  const result = evaluateSoakAcceptance(passingInput);
  assert.equal(result.passed, true);
  assert.deepEqual(result.failures, []);
});

for (const [field, value] of [
  ['pageErrorCount', 1],
  ['consoleErrorCount', 1],
  ['runtimeImageLoadFailureCount', 1],
  ['runtimeFailureEventCount', 1],
  ['workerFailureCount', 1],
  ['criticalEvidenceWriteErrors', 1],
  ['pendingRequestCount', 1],
  ['pendingDecoderJobCount', 1],
  ['allCleanCloses', false],
  ['imageReadinessVerifiedLoops', 19],
  ['droppedPerformanceSamples', 1],
  ['steadyStateSlopeMbPerLoop', 0.05001],
  ['mprWaitsForReady', false],
]) {
  test(`fails when a critical negative control is injected: ${field}`, () => {
    const result = evaluateSoakAcceptance({ ...passingInput, [field]: value });
    assert.equal(result.passed, false);
    assert.ok(result.failures.length > 0);
  });
}

test('fails a run that stops before its configured duration', () => {
  const result = evaluateSoakAcceptance({
    ...passingInput,
    elapsedSeconds: 1799.9,
  });
  assert.equal(result.passed, false);
  assert.ok(result.failures.includes('configuredDurationCompleted'));
});

test('fails if pending-request diagnostics had to drop entries', () => {
  const result = evaluateSoakAcceptance({
    ...passingInput,
    droppedPendingRequests: 1,
  });
  assert.equal(result.passed, false);
  assert.ok(result.failures.includes('noPendingBrowserRequests'));
});

test('fails if completedLoops is zero even if imageReadinessVerifiedLoops is also zero', () => {
  const result = evaluateSoakAcceptance({
    ...passingInput,
    completedLoops: 0,
    imageReadinessVerifiedLoops: 0,
  });
  assert.equal(result.passed, false);
  assert.ok(result.failures.includes('verifiedImageReadinessForEveryLoop'));
});

test('fails negative control when injected runtime failure causes both nonzero failure count and critical sink error', () => {
  const result = evaluateSoakAcceptance({
    ...passingInput,
    runtimeImageLoadFailureCount: 2,
    runtimeFailureEventCount: 2,
    workerFailureCount: 1,
    criticalEvidenceWriteErrors: 1,
  });
  assert.equal(result.passed, false);
  assert.equal(result.failures.length, 4);
});

test('summarizes nearest-rank percentiles and early-versus-late windows', () => {
  assert.deepEqual(summarizeLatencies([10, 20, 30, 40]), {
    count: 4,
    minMs: 10,
    p50Ms: 20,
    p95Ms: 40,
    p99Ms: 40,
    maxMs: 40,
    meanMs: 25,
  });
  assert.deepEqual(compareLatencyWindow([10, 20, 30, 40], 0.5), {
    early: {
      count: 2,
      minMs: 10,
      p50Ms: 10,
      p95Ms: 20,
      p99Ms: 20,
      maxMs: 20,
      meanMs: 15,
    },
    late: {
      count: 2,
      minMs: 30,
      p50Ms: 30,
      p95Ms: 40,
      p99Ms: 40,
      maxMs: 40,
      meanMs: 35,
    },
  });
});
