#!/usr/bin/env node
/**
 * wave6-heap-buffers.mjs — A5-06 ArrayBuffer drill-down (diagnostic).
 *
 * Lists every JSArrayBufferData node (native) in the before/after
 * snapshots with its self-size, and for the largest AFTER-only
 * buffers prints a deep retainer path (depth 30) plus the immediate
 * retainer chain (first 3 hops, most informative).
 *
 * Usage: TMPDIR=~/workspace/.verify-tmp/wave6 node tests/headless/wave6-heap-buffers.mjs
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = process.env.TMPDIR || os.tmpdir();

function load(file) {
  const snap = JSON.parse(fs.readFileSync(file, 'utf8'));
  const meta = snap.snapshot.meta;
  const nodeFields = meta.node_fields;
  const nodeTypes = meta.node_types[0];
  const edgeTypes = meta.edge_types[0];
  const typeIdx = nodeFields.indexOf('type');
  const nameIdx = nodeFields.indexOf('name');
  const selfSizeIdx = nodeFields.indexOf('self_size');
  const edgeCountIdx = nodeFields.indexOf('edge_count');
  const NFC = nodeFields.length;
  const strings = snap.strings;
  const nodes = snap.nodes;
  const edges = snap.edges;
  const N = snap.snapshot.node_count;
  const nodeType = new Uint8Array(N);
  const nodeName = new Array(N);
  const nodeSelf = new Float64Array(N);
  const nodeEdgeStart = new Uint32Array(N + 1);
  let edgePos = 0;
  for (let i = 0; i < N; i++) {
    const pos = i * NFC;
    nodeType[i] = nodes[pos + typeIdx];
    nodeName[i] = strings[nodes[pos + nameIdx]];
    nodeSelf[i] = nodes[pos + selfSizeIdx];
    nodeEdgeStart[i] = edgePos;
    edgePos += nodes[pos + edgeCountIdx] * 3;
  }
  nodeEdgeStart[N] = edgePos;
  const incoming = new Array(N);
  for (let i = 0; i < N; i++) {
    const start = nodeEdgeStart[i];
    const end = nodeEdgeStart[i + 1];
    for (let e = start; e < end; e += 3) {
      const etype = edgeTypes[edges[e]];
      const nameOrIndex = edges[e + 1];
      const to = edges[e + 2] / NFC;
      const label = etype === 'element' ? `[${nameOrIndex}]` : (strings[nameOrIndex] ?? String(nameOrIndex));
      if (!incoming[to]) incoming[to] = [];
      incoming[to].push({ from: i, label });
    }
  }
  return { nodeTypes, nodeType, nodeName, nodeSelf, incoming, N };
}

function labelOf(S, i) {
  return `${S.nodeTypes[S.nodeType[i]]}:${S.nodeName[i] ?? ''}`;
}
function isRoot(S, i) {
  return i === 0 || S.nodeName[i] === '(GC roots)';
}
function retainerPath(S, target, maxDepth = 30) {
  const prev = new Map([[target, null]]);
  const prevLabel = new Map();
  const queue = [target];
  let found = null;
  while (queue.length > 0) {
    const cur = queue.shift();
    if (isRoot(S, cur)) { found = cur; break; }
    let d = 0;
    let n = cur;
    while (prev.get(n) !== null && prev.get(n) !== undefined) { n = prev.get(n); d++; if (d > maxDepth) break; }
    if (d >= maxDepth) continue;
    for (const inc of S.incoming[cur] ?? []) {
      if (!prev.has(inc.from)) {
        prev.set(inc.from, cur);
        prevLabel.set(inc.from, inc.label);
        queue.push(inc.from);
      }
    }
  }
  if (found === null) return null;
  const path = [];
  let n = found;
  while (n !== null && n !== undefined) { path.push(n); n = prev.get(n); }
  path.reverse();
  // path[0] = target ... path[last] = root. Print retainer chain:
  // target RETAINED-BY next RETAINED-BY ... (edge label = property name on the retainer)
  return path.map((node, idx) => (idx === 0 ? labelOf(S, node) : `  <- ${labelOf(S, node)} [via ${prevLabel.get(node) ?? '?'}]`)).join('\n');
}

const before = load(path.join(TMP, 'wave6-heap-before.heapsnapshot'));
const after = load(path.join(TMP, 'wave6-heap-after.heapsnapshot'));

function buffers(S) {
  const out = [];
  for (let i = 0; i < S.N; i++) {
    if (S.nodeTypes[S.nodeType[i]] === 'native' && (S.nodeName[i] ?? '').endsWith('JSArrayBufferData')) {
      out.push({ idx: i, self: S.nodeSelf[i] });
    }
  }
  return out.sort((a, b) => b.self - a.self);
}
const bBefore = buffers(before);
const bAfter = buffers(after);
console.log(`before: ${bBefore.length} JSArrayBufferData nodes, ${(bBefore.reduce((s, b) => s + b.self, 0) / 1024).toFixed(1)} KB`);
console.log(`after:  ${bAfter.length} JSArrayBufferData nodes, ${(bAfter.reduce((s, b) => s + b.self, 0) / 1024).toFixed(1)} KB`);
console.log('\n--- after-snapshot buffers by size (top 15) ---');
for (const b of bAfter.slice(0, 15)) {
  console.log(`  ${(b.self / 1024).toFixed(1)} KB  node#${b.idx}`);
}
console.log('\n--- before-snapshot buffers by size (top 15) ---');
for (const b of bBefore.slice(0, 15)) {
  console.log(`  ${(b.self / 1024).toFixed(1)} KB  node#${b.idx}`);
}
// Size histogram of the growth: how many after-buffers are in each size band.
const bands = {};
for (const b of bAfter) {
  const kb = b.self / 1024;
  const band = kb < 1 ? '<1KB' : kb < 16 ? '1-16KB' : kb < 64 ? '16-64KB' : kb < 256 ? '64-256KB' : '256KB+';
  bands[band] = (bands[band] ?? 0) + 1;
}
console.log('\nafter size bands:', JSON.stringify(bands));
const bandsB = {};
for (const b of bBefore) {
  const kb = b.self / 1024;
  const band = kb < 1 ? '<1KB' : kb < 16 ? '1-16KB' : kb < 64 ? '16-64KB' : kb < 256 ? '64-256KB' : '256KB+';
  bandsB[band] = (bandsB[band] ?? 0) + 1;
}
console.log('before size bands:', JSON.stringify(bandsB));

console.log('\n--- deep retainer paths for the 3 largest after-buffers ---');
for (const b of bAfter.slice(0, 3)) {
  console.log(`\n## buffer ${(b.self / 1024).toFixed(1)} KB (node#${b.idx})`);
  console.log(retainerPath(after, b.idx) ?? '(no path to a GC root within depth 30)');
}
