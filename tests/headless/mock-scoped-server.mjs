#!/usr/bin/env node
/**
 * mock-scoped-server.mjs — start the mock DICOMweb gateway in SCOPED
 * mode for headless checks that need a real launch token (remediation
 * check: B-01 renewal, B-12 patient launch).
 *
 * The standalone mock (`node tests/mock-dicomweb-server.mjs [port]`)
 * runs UNSCOPED only; scoped mode is available through the exported
 * `startMockDicomwebServer(port, options)`. This launcher wires the
 * scoped options for the synthetic CT phantom:
 *
 *   scopedToken      'remediation-scoped-token'
 *   scopedStudyUIDs  [CT phantom StudyInstanceUID]
 *   expiredToken     'remediation-expired-token'
 *   renewedToken     'mock-renewed-token'
 *
 * Usage: node tests/headless/mock-scoped-server.mjs [port]  (default 8044)
 */
import { startMockDicomwebServer } from '../../apps/viewer/tests/mock-dicomweb-server.mjs';

export const SCOPED_TOKEN = 'remediation-scoped-token';
export const EXPIRED_TOKEN = 'remediation-expired-token';
export const RENEWED_TOKEN = 'mock-renewed-token';
export const PHANTOM_STUDY_UID = '1.2.826.0.1.3680043.8.498.38038141909108577931230305512492347028';

const port = Number(process.argv[2] ?? 8044);
const handle = await startMockDicomwebServer(port, {
  scopedToken: SCOPED_TOKEN,
  scopedStudyUIDs: [PHANTOM_STUDY_UID],
  expiredToken: EXPIRED_TOKEN,
  renewedToken: RENEWED_TOKEN,
});
console.log(`scoped mock DICOMweb on :${handle.port} (token ${SCOPED_TOKEN})`);
