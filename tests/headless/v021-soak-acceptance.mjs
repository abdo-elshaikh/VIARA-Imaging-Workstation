export const MEMORY_SLOPE_LIMIT_MB_PER_LOOP = 0.05;

export function evaluateSoakAcceptance(input) {
  const checks = {
    configuredDurationCompleted:
      Number.isFinite(input.configuredDurationSeconds) &&
      Number.isFinite(input.elapsedSeconds) &&
      input.configuredDurationSeconds > 0 &&
      input.elapsedSeconds >= input.configuredDurationSeconds,
    noPageErrors: input.pageErrorCount === 0,
    noUnexpectedConsoleErrors: input.consoleErrorCount === 0,
    noRuntimeImageLoadFailures: input.runtimeImageLoadFailureCount === 0,
    noRuntimeReliabilityFailures: input.runtimeFailureEventCount === 0,
    noWorkerFailures: input.workerFailureCount === 0,
    criticalFailureEvidencePersisted:
      input.criticalEvidenceWriteErrors === 0,
    noPendingBrowserRequests:
      input.pendingRequestCount === 0 && input.droppedPendingRequests === 0,
    noPendingDecoderJobs: input.pendingDecoderJobCount === 0,
    cleanStudyCloses: input.allCleanCloses === true,
    verifiedImageReadinessForEveryLoop:
      input.completedLoops > 0 &&
      input.imageReadinessVerifiedLoops === input.completedLoops,
    performanceSampleCoverageComplete:
      input.droppedPerformanceSamples === 0,
    existingMemoryGrowthLimitMet:
      Number.isFinite(input.steadyStateSlopeMbPerLoop) &&
      input.steadyStateSlopeMbPerLoop <= MEMORY_SLOPE_LIMIT_MB_PER_LOOP,
    mprReadinessWaitCompleted:
      input.mprEnabled !== true || input.mprWaitsForReady === true,
  };
  const failures = Object.entries(checks)
    .filter(([, passed]) => !passed)
    .map(([name]) => name);
  return { passed: failures.length === 0, checks, failures };
}

export function summarizeLatencies(values) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const percentile = (fraction) =>
    sorted[Math.max(0, Math.ceil(sorted.length * fraction) - 1)];
  return {
    count: sorted.length,
    minMs: +sorted[0].toFixed(1),
    p50Ms: +percentile(0.5).toFixed(1),
    p95Ms: +percentile(0.95).toFixed(1),
    p99Ms: +percentile(0.99).toFixed(1),
    maxMs: +sorted[sorted.length - 1].toFixed(1),
    meanMs: +(
      sorted.reduce((sum, value) => sum + value, 0) / sorted.length
    ).toFixed(1),
  };
}

export function compareLatencyWindow(values, fraction = 0.25) {
  if (values.length === 0) return { early: null, late: null };
  const windowSize = Math.max(1, Math.floor(values.length * fraction));
  return {
    early: summarizeLatencies(values.slice(0, windowSize)),
    late: summarizeLatencies(values.slice(-windowSize)),
  };
}
