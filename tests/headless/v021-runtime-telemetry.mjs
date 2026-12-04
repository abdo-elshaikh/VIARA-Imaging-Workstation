const EVENT_LIMIT = 2048;
const FAILURE_LIMIT = 128;
const WORKER_LIMIT = 128;
const TEXT_LIMIT = 3000;
const COUNTER_KEY_LIMIT = 4096;
const CACHE_TRACKING_LIMIT = 4096;
const VIEWPORT_TRACKING_LIMIT = 64;

export async function installRuntimeTelemetry(page, options = {}) {
  if (typeof options.onCriticalEvent === 'function') {
    await page.exposeFunction(
      '__viaraPersistCriticalEvent',
      options.onCriticalEvent,
    );
  }
  await page.addInitScript(({
    eventLimit,
    failureLimit,
    workerLimit,
    textLimit,
    counterKeyLimit,
    cacheTrackingLimit,
    viewportTrackingLimit,
    hasCriticalSink,
  }) => {
    const events = [];
    const failures = [];
    const workers = [];
    const pendingByWorker = new Map();
    const blobs = new Map();
    const counts = Object.create(null);
    const countsByWorker = new Map();
    const countsByViewport = new Map();
    const countsByImageRequest = new Map();
    const currentImageByViewport = new Map();
    const cachedImageIds = new Set();
    const cacheObservationSeen = new Set();
    const heldDecoderResponses = [];
    let cacheAddedTotal = 0;
    let cacheRemovedTotal = 0;
    let activeWorkerCount = 0;
    let holdNextDecoderResponse = false;
    let nextWorkerId = 0;
    let nextBlobId = 0;
    let droppedEvents = 0;
    let droppedFailures = 0;
    let droppedWorkers = 0;
    let droppedCounterKeys = 0;
    let droppedCacheTracking = 0;
    let droppedViewportTracking = 0;
    let criticalSinkErrors = 0;
    let criticalWriteQueue = Promise.resolve();

    const failureTypes = new Set([
      'IMAGE_LOAD_ERROR',
      'WEBGL_CONTEXT_LOST',
      'RENDERING_ERROR',
      'CORNERSTONE_IMAGE_LOAD_FAILED',
      'CORNERSTONE_VOLUME_LOADED_FAILED',
      'worker-error',
      'worker-messageerror',
      'decoder-job-rejected',
      'unhandledrejection',
      'window-error',
      'webglcontextlost',
      'CORNERSTONE_WEBGL_CONTEXT_LOST',
      'CORNERSTONE_RENDER_PATH_ERROR',
      'CACHE_SIZE_EXCEEDED',
    ]);

    function countKey(counter, key) {
      if (key == null || key === '') return;
      const normalized = String(key).slice(0, 256);
      if (counter.has(normalized)) {
        counter.set(normalized, counter.get(normalized) + 1);
      } else if (counter.size < counterKeyLimit) {
        counter.set(normalized, 1);
      } else {
        droppedCounterKeys += 1;
      }
    }

    function persistCritical(event) {
      if (!hasCriticalSink || typeof window.__viaraPersistCriticalEvent !== 'function') {
        return;
      }
      criticalWriteQueue = criticalWriteQueue
        .then(() => window.__viaraPersistCriticalEvent(event))
        .then((result) => {
          if (result?.ok === false) criticalSinkErrors += 1;
        })
        .catch(() => {
          criticalSinkErrors += 1;
        });
    }

    function push(type, detail = {}) {
      const event = { at: new Date().toISOString(), type, detail };
      counts[type] = (counts[type] ?? 0) + 1;
      countKey(countsByWorker, detail.workerId);
      countKey(countsByViewport, detail.viewportId);
      const imageRequestKey = detail.workerId != null && detail.requestId != null
        ? `${detail.workerId}:${detail.requestId}`
        : detail.requestId ?? detail.imageId;
      countKey(countsByImageRequest, imageRequestKey);
      events.push(event);
      if (events.length > eventLimit) {
        events.splice(0, events.length - eventLimit);
        droppedEvents += 1;
      }
      if (failureTypes.has(type)) {
        failures.push(event);
        if (failures.length > failureLimit) {
          failures.shift();
          droppedFailures += 1;
        }
        persistCritical(event);
      }
    }

    function safeString(value) {
      return typeof value === 'string' ? value.slice(0, textLimit) : undefined;
    }

    function errorSummary(value, depth = 0) {
      if (value == null || depth >= 6) return value == null ? undefined : { truncated: true };
      if (typeof value !== 'object') return { message: String(value).slice(0, textLimit) };
      return {
        name: safeString(value.name),
        message: safeString(value.message),
        stack: safeString(value.stack),
        cause: value.cause !== undefined ? errorSummary(value.cause, depth + 1) : undefined,
      };
    }

    function getNumber(value) {
      return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
    }

    function payloadSummary(data) {
      const summary = {};
      if (!data || typeof data !== 'object') return summary;
      for (const key of ['type', 'action', 'taskType', 'taskId', 'imageId', 'sopInstanceUID', 'transferSyntaxUID']) {
        if (typeof data[key] === 'string' || typeof data[key] === 'number') summary[key] = data[key];
      }
      if (data.id !== undefined) summary.requestId = String(data.id).slice(0, 160);
      if (data.error !== undefined) summary.error = errorSummary(data.error);

      const args = Array.isArray(data.argumentList)
        ? data.argumentList
        : data.argumentList && typeof data.argumentList === 'object'
          ? Object.keys(data.argumentList)
            .filter((key) => /^(0|[1-9]\d*)$/.test(key))
            .sort((a, b) => Number(a) - Number(b))
            .map((key) => data.argumentList[key])
          : [];
      let payload = args[0];
      for (let depth = 0; depth < 5 && payload && typeof payload === 'object' &&
        Object.prototype.hasOwnProperty.call(payload, 'value'); depth += 1) {
        payload = payload.value;
      }
      const frame = payload?.imageFrame ?? payload;
      if (frame && typeof frame === 'object') {
        for (const key of ['imageId', 'sopInstanceUID', 'rows', 'columns', 'bitsAllocated', 'pixelRepresentation']) {
          const value = frame[key];
          if (typeof value === 'string' || typeof value === 'number') summary[key] = value;
        }
        summary.compressedPixelBytes = getNumber(frame.pixelData?.byteLength) ??
          getNumber(frame.pixelData?.length) ??
          getNumber(payload?.pixelData?.byteLength);
      }
      const syntax = payload?.transferSyntaxUID ?? payload?.transferSyntax ?? args[1];
      if (typeof syntax === 'string') summary.transferSyntaxUID = syntax;
      const result = data.value?.pixelData ?? data.value;
      summary.decodedPixelBytes = getNumber(result?.byteLength) ?? getNumber(result?.length);
      return summary;
    }

    const cornerstoneEvents = new Set([
      'IMAGE_LOAD_ERROR',
      'IMAGE_LOADED',
      'IMAGE_RENDERED',
      'IMAGE_CACHE_IMAGE_ADDED',
      'IMAGE_CACHE_IMAGE_REMOVED',
      'VOLUME_CACHE_VOLUME_ADDED',
      'VOLUME_CACHE_VOLUME_REMOVED',
      'WEB_WORKER_PROGRESS',
      'PRE_STACK_NEW_IMAGE',
      'STACK_NEW_IMAGE',
      'WEBGL_CONTEXT_LOST',
      'WEBGL_CONTEXT_RESTORED',
      'RENDERING_ERROR',
      'CORNERSTONE_IMAGE_LOAD_FAILED',
      'CORNERSTONE_IMAGE_LOADED',
      'CORNERSTONE_IMAGE_RETRIEVAL_STAGE',
      'CORNERSTONE_IMAGE_RENDERED',
      'CORNERSTONE_IMAGE_CACHE_IMAGE_ADDED',
      'CORNERSTONE_IMAGE_CACHE_IMAGE_REMOVED',
      'CORNERSTONE_VOLUME_CACHE_VOLUME_ADDED',
      'CORNERSTONE_VOLUME_CACHE_VOLUME_REMOVED',
      'CORNERSTONE_VOLUME_LOADED',
      'CORNERSTONE_VOLUME_LOADED_FAILED',
      'CORNERSTONE_WEB_WORKER_PROGRESS',
      'CORNERSTONE_WEBGL_CONTEXT_LOST',
      'CORNERSTONE_WEBGL_CONTEXT_RESTORED',
      'CORNERSTONE_RENDER_PATH_ERROR',
      'CORNERSTONE_PRE_STACK_NEW_IMAGE',
      'CORNERSTONE_STACK_NEW_IMAGE',
    ]);

    const observedEventTargets = new WeakSet();
    const recordedEvents = new WeakSet();
    const recordCornerstoneEvent = (event) => {
      if (!event || !cornerstoneEvents.has(event.type) || recordedEvents.has(event)) return;
      recordedEvents.add(event);
      const detail = event.detail;
      const normalizedType = event.type.startsWith('CORNERSTONE_')
        ? event.type.slice('CORNERSTONE_'.length)
        : event.type;
      const summary = {};
      if (detail && typeof detail === 'object') {
          for (const key of ['imageId', 'imageIdIndex', 'viewportId', 'renderingEngineId', 'status']) {
            if (typeof detail[key] === 'string' || typeof detail[key] === 'number') summary[key] = detail[key];
          }
          if (detail.error !== undefined) summary.error = errorSummary(detail.error);
          if (detail.reason !== undefined) summary.reason = errorSummary(detail.reason);
          const image = detail.image;
          if (image && typeof image === 'object') {
            let pixelData;
            try {
              pixelData = image.getPixelData?.();
            } catch {
              pixelData = undefined;
            }
            summary.image = {
              imageId: image.imageId,
              sopInstanceUID: image.sopInstanceUID,
              transferSyntaxUID: image.transferSyntaxUID,
              rows: image.rows,
              columns: image.columns,
              numberOfComponents: image.numberOfComponents,
              decodedPixelCount: getNumber(pixelData?.length),
              pixelType: pixelData?.constructor?.name,
              sampledPixels: pixelData?.length
                ? [
                    pixelData[0],
                    pixelData[Math.floor(pixelData.length / 2)],
                    pixelData[pixelData.length - 1],
                  ].map(getNumber)
                : [],
              centerPixel: pixelData?.length && image.rows && image.columns
                ? getNumber(
                    pixelData[
                      (
                        Math.floor(image.rows / 2) * image.columns +
                        Math.floor(image.columns / 2)
                      ) * (getNumber(image.numberOfComponents) ?? 1)
                    ],
                  )
                : null,
            };
            const expectedPixelCount =
              getNumber(image.rows) *
              getNumber(image.columns) *
              getNumber(image.numberOfComponents);
            summary.image.pixelCountValid =
              Number.isInteger(expectedPixelCount) &&
              expectedPixelCount > 0 &&
              summary.image.decodedPixelCount === expectedPixelCount;
          }
          if (normalizedType === 'STACK_NEW_IMAGE' && detail.imageId && detail.viewportId) {
            if (
              currentImageByViewport.has(detail.viewportId) ||
              currentImageByViewport.size < viewportTrackingLimit
            ) {
              currentImageByViewport.set(detail.viewportId, detail.imageId);
            } else {
              droppedViewportTracking += 1;
            }
          }
          const cacheImageId = typeof detail.imageId === 'string'
            ? detail.imageId
            : typeof detail.image?.imageId === 'string'
              ? detail.image.imageId
              : undefined;
          if (normalizedType === 'IMAGE_CACHE_IMAGE_ADDED' && cacheImageId) {
            cacheAddedTotal += 1;
            if (
              cacheObservationSeen.has(cacheImageId) ||
              cacheObservationSeen.size < cacheTrackingLimit
            ) {
              cachedImageIds.add(cacheImageId);
              cacheObservationSeen.add(cacheImageId);
            } else {
              droppedCacheTracking += 1;
            }
          }
          if (normalizedType === 'IMAGE_CACHE_IMAGE_REMOVED' && cacheImageId) {
            cacheRemovedTotal += 1;
            cachedImageIds.delete(cacheImageId);
            if (
              cacheObservationSeen.has(cacheImageId) ||
              cacheObservationSeen.size < cacheTrackingLimit
            ) {
              cacheObservationSeen.add(cacheImageId);
            } else {
              droppedCacheTracking += 1;
            }
          }
          if (normalizedType === 'IMAGE_RENDERED' && typeof detail.viewportId === 'string') {
            const correlatedImageId = currentImageByViewport.get(detail.viewportId);
            if (correlatedImageId) {
              summary.correlatedImageId = correlatedImageId;
              summary.cachePresentAtRender = cacheObservationSeen.has(correlatedImageId)
                ? cachedImageIds.has(correlatedImageId)
                : null;
            }
          }
      }
      push(event.type, summary);
    };

    const originalDispatch = EventTarget.prototype.dispatchEvent;
    EventTarget.prototype.dispatchEvent = function (event) {
      recordCornerstoneEvent(event);
      return originalDispatch.call(this, event);
    };

    window.addEventListener('webglcontextlost', () => push('webglcontextlost'), true);
    window.addEventListener('webglcontextrestored', () => push('webglcontextrestored'), true);
    window.addEventListener('unhandledrejection', (event) => {
      push('unhandledrejection', errorSummary(event.reason));
    });
    window.addEventListener('error', (event) => {
      push('window-error', {
        message: safeString(event.message),
        filename: safeString(event.filename),
        line: event.lineno,
        column: event.colno,
      });
    });

    const NativeWorker = globalThis.Worker;
    if (NativeWorker) {
      globalThis.Worker = new Proxy(NativeWorker, {
        construct(target, args) {
          const worker = Reflect.construct(target, args, target);
          const workerId = ++nextWorkerId;
          const record = {
            workerId,
            url: String(args[0] ?? '').slice(0, 500),
            createdAt: new Date().toISOString(),
            errors: 0,
            pendingJobs: 0,
            completedJobs: 0,
            failedJobs: 0,
            terminated: false,
          };
          const pending = new Map();
          let anonymousId = 0;
          workers.push(record);
          if (workers.length > workerLimit) {
            const removed = workers.shift();
            pendingByWorker.delete(removed.workerId);
            droppedWorkers += 1;
          }
          pendingByWorker.set(workerId, pending);
          activeWorkerCount += 1;
          push('worker-created', { workerId, url: record.url, activeWorkerCount });

          if (/decodeImageFrameWorker/i.test(record.url)) {
            worker.addEventListener('message', (event) => {
              if (!holdNextDecoderResponse) return;
              holdNextDecoderResponse = false;
              event.stopImmediatePropagation();
              const suppliedId = event.data && (
                typeof event.data.id === 'string' || typeof event.data.id === 'number'
              ) ? String(event.data.id) : undefined;
              const requestId = suppliedId && pending.has(suppliedId)
                ? suppliedId
                : pending.keys().next().value;
              const job = requestId === undefined ? undefined : pending.get(requestId);
              heldDecoderResponses.push({ worker, data: event.data, workerId, requestId });
              push('decoder-response-held', {
                workerId,
                requestId,
                imageId: job?.summary?.imageId,
                pendingJobs: pending.size,
              });
            });
          }

          worker.addEventListener('error', (event) => {
            record.errors += 1;
            record.failedJobs += 1;
            push('worker-error', {
              workerId,
              message: safeString(event.message),
              filename: safeString(event.filename),
              line: event.lineno,
            });
          });
          worker.addEventListener('messageerror', () => {
            record.errors += 1;
            push('worker-messageerror', { workerId });
          });

          const originalPostMessage = worker.postMessage.bind(worker);
          try {
            worker.postMessage = (data, ...rest) => {
              const summary = payloadSummary(data);
              const requestId = data && (typeof data.id === 'string' || typeof data.id === 'number')
                ? String(data.id)
                : `anonymous-${++anonymousId}`;
              pending.set(requestId, { startedAt: performance.now(), summary });
              while (pending.size > 128) pending.delete(pending.keys().next().value);
              record.pendingJobs = pending.size;
              push('decoder-job-posted', { workerId, requestId, ...summary, pendingJobs: pending.size });
              return originalPostMessage(data, ...rest);
            };
          } catch {
            push('worker-postmessage-instrumentation-unavailable', { workerId });
          }

          worker.addEventListener('message', (event) => {
            const data = event.data;
            const suppliedId = data && (typeof data.id === 'string' || typeof data.id === 'number')
              ? String(data.id)
              : undefined;
            const requestId = suppliedId && pending.has(suppliedId)
              ? suppliedId
              : pending.keys().next().value;
            const job = requestId === undefined ? undefined : pending.get(requestId);
            if (requestId !== undefined) pending.delete(requestId);
            record.pendingJobs = pending.size;
            record.completedJobs += 1;
            const detail = {
              workerId,
              requestId,
              durationMs: job ? +(performance.now() - job.startedAt).toFixed(1) : undefined,
              pendingJobs: pending.size,
              ...payloadSummary(data),
            };
            if (data?.error) record.failedJobs += 1;
            push(data?.error ? 'decoder-job-rejected' : 'decoder-job-completed', detail);
          });

          const originalTerminate = worker.terminate.bind(worker);
          try {
            worker.terminate = () => {
              if (!record.terminated) {
                record.terminated = true;
                record.terminatedWithPendingJobs = pending.size;
                activeWorkerCount = Math.max(0, activeWorkerCount - 1);
                pending.clear();
                record.pendingJobs = 0;
                push('worker-terminated', { workerId, activeWorkerCount });
              }
              return originalTerminate();
            };
          } catch {
            push('worker-termination-instrumentation-unavailable', { workerId });
          }
          return worker;
        },
      });
    }

    const originalCreateObjectURL = URL.createObjectURL?.bind(URL);
    const originalRevokeObjectURL = URL.revokeObjectURL?.bind(URL);
    if (originalCreateObjectURL) {
      URL.createObjectURL = (blob) => {
        const url = originalCreateObjectURL(blob);
        const blobId = ++nextBlobId;
        blobs.set(url, { blobId, size: getNumber(blob?.size), type: safeString(blob?.type) });
        if (blobs.size > 256) blobs.delete(blobs.keys().next().value);
        push('blob-url-created', {
          blobId,
          size: getNumber(blob?.size),
          type: safeString(blob?.type),
          trackedActive: blobs.size,
        });
        return url;
      };
    }
    if (originalRevokeObjectURL) {
      URL.revokeObjectURL = (url) => {
        const blob = blobs.get(url);
        blobs.delete(url);
        push('blob-url-revoked', { blobId: blob?.blobId ?? null, trackedActive: blobs.size });
        return originalRevokeObjectURL(url);
      };
    }

    Object.defineProperty(window, '__viaraRuntimeDiagnostics', {
      configurable: false,
      enumerable: false,
      value: {
        attachCornerstoneEventTarget(target) {
          if (!target || typeof target.dispatchEvent !== 'function') {
            throw new Error('Cornerstone event target must expose dispatchEvent.');
          }
          if (observedEventTargets.has(target)) return false;
          const targetDispatch = target.dispatchEvent;
          target.dispatchEvent = function (event) {
            recordCornerstoneEvent(event);
            return targetDispatch.call(this, event);
          };
          observedEventTargets.add(target);
          push('cornerstone-event-target-attached');
          return true;
        },
        snapshot() {
          const pending = [];
          for (const [workerId, jobs] of pendingByWorker) {
            for (const [requestId, job] of jobs) {
              pending.push({
                workerId,
                requestId,
                durationMs: +(performance.now() - job.startedAt).toFixed(1),
                ...job.summary,
              });
            }
          }
          return {
            events: [...events],
            failures: [...failures],
            counts: { ...counts },
            retainedSampleCounts: {
              eventsRetained: events.length,
              failuresRetained: failures.length,
              workersRetained: workers.length,
            },
            cacheSummary: {
              addedTotal: cacheAddedTotal,
              removedTotal: cacheRemovedTotal,
              currentlyTrackedCount: cachedImageIds.size,
              trackedIds: [...cachedImageIds].slice(0, 256),
            },
            droppedEvents,
            droppedFailures,
            droppedWorkers,
            droppedCounterKeys,
            droppedCacheTracking,
            droppedViewportTracking,
            workers: {
              activeCount: activeWorkerCount,
              pendingJobCount: pending.length,
              pending,
              records: [...workers],
            },
            heldDecoderResponses: heldDecoderResponses.map(({ workerId, requestId }) => ({
              workerId,
              requestId,
            })),
            holdNextDecoderResponseArmed: holdNextDecoderResponse,
            blobUrls: {
              trackedActive: blobs.size,
              tracked: [...blobs.values()],
            },
            jsHeap: performance.memory ? {
              usedBytes: performance.memory.usedJSHeapSize,
              totalBytes: performance.memory.totalJSHeapSize,
            } : null,
            countsByWorker: Object.fromEntries(countsByWorker),
            countsByViewport: Object.fromEntries(countsByViewport),
            countsByImageRequest: Object.fromEntries(countsByImageRequest),
            criticalSinkErrors,
          };
        },
        async flushCriticalEvents() {
          await criticalWriteQueue;
          return { criticalSinkErrors };
        },
        armNextDecoderResponseHold() {
          if (holdNextDecoderResponse || heldDecoderResponses.length > 0) {
            throw new Error('A decoder response hold is already armed or pending release.');
          }
          holdNextDecoderResponse = true;
          push('decoder-response-hold-armed');
        },
        releaseHeldDecoderResponses() {
          holdNextDecoderResponse = false;
          const held = heldDecoderResponses.splice(0);
          for (const response of held) {
            response.worker.dispatchEvent(new MessageEvent('message', { data: response.data }));
            push('decoder-response-released', {
              workerId: response.workerId,
              requestId: response.requestId,
            });
          }
          return { releasedCount: held.length };
        },
      },
    });
  }, {
    eventLimit: EVENT_LIMIT,
    failureLimit: FAILURE_LIMIT,
    workerLimit: WORKER_LIMIT,
    textLimit: TEXT_LIMIT,
    counterKeyLimit: COUNTER_KEY_LIMIT,
    cacheTrackingLimit: CACHE_TRACKING_LIMIT,
    viewportTrackingLimit: VIEWPORT_TRACKING_LIMIT,
    hasCriticalSink: typeof options.onCriticalEvent === 'function',
  });

  const hostEvents = [];
  const hostCounts = {
    pageErrors: 0,
    consoleErrors: 0,
    consoleWarnings: 0,
    requestFailed: 0,
  };
  const pushHost = (type, detail) => {
    hostEvents.push({ at: new Date().toISOString(), type, detail });
    if (hostEvents.length > EVENT_LIMIT) hostEvents.shift();
  };
  page.on('pageerror', (error) => {
    hostCounts.pageErrors += 1;
    pushHost('page-error', {
      name: error.name,
      message: error.message?.slice(0, TEXT_LIMIT),
      stack: error.stack?.slice(0, TEXT_LIMIT),
    });
  });
  page.on('console', (message) => {
    if (message.type() === 'error') {
      hostCounts.consoleErrors += 1;
      pushHost('console-error', { text: message.text().slice(0, TEXT_LIMIT) });
    } else if (message.type() === 'warning') {
      hostCounts.consoleWarnings += 1;
      pushHost('console-warning', { text: message.text().slice(0, TEXT_LIMIT) });
    }
  });
  page.on('requestfailed', (request) => {
    hostCounts.requestFailed += 1;
    pushHost('request-failed', {
      url: request.url().slice(0, 1000),
      failure: request.failure()?.errorText?.slice(0, 1000),
    });
  });

  return {
    snapshot: () => page.evaluate(() => window.__viaraRuntimeDiagnostics?.snapshot() ?? null),
    flushCriticalEvents: () => page.evaluate(
      () => window.__viaraRuntimeDiagnostics?.flushCriticalEvents() ?? null,
    ),
    hostEvents,
    hostCounts,
  };
}
