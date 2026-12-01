#!/usr/bin/env node
/**
 * wave6-heap-retainers.mjs — A5-06 retainer walk (diagnostic).
 *
 * Given a .heapsnapshot, find the nodes matching a selector and walk
 * their INCOMING edges (retainers) back to a GC root, printing the
 * shortest retaining path. This names WHAT holds a retained object —
 * the (type, name) aggregation alone cannot tell a leak from V8
 * code-cache growth.
 *
 * Usage: TMPDIR=~/workspace/.verify-tmp/wave6 node tests/headless/wave6-heap-retainers.mjs [snapshot] [max-paths-per-target]
 * Defaults: $TMPDIR/wave6-heap-after.heapsnapshot, 5 paths per target.
 *
 * Targets:
 *  - native JSArrayBufferData nodes (the +1.5 MB / 31-buffer growth)
 *  - string nodes containing '1.2.826' (the retained study-UID strings)
 *  - native DOMRectReadOnly nodes (the +300 DOMRect growth, if any)
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const TMP = process.env.TMPDIR || os.tmpdir();
const file = process.argv[2] ?? path.join(TMP, 'wave6-heap-after.heapsnapshot');
const MAX_PATHS = Number(process.argv[3] ?? 5);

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
console.log(`loaded ${N} nodes, ${edgePos / 3} edges`);

// Reverse adjacency: target ordinal -> [{from, label}]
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

function label(i) {
  return `${nodeTypes[nodeType[i]]}:${nodeName[i] ?? ''}`;
}
function isRoot(i) {
  return i === 0 || nodeName[i] === '(GC roots)';
}

/** BFS upward from `target` to a GC root; returns the path (target -> ... -> root) or null. */
function shortestRetainerPath(target, maxDepth = 14) {
  const prev = new Map([[target, null]]);
  const prevLabel = new Map();
  const queue = [target];
  let found = null;
  while (queue.length > 0) {
    const cur = queue.shift();
    if (isRoot(cur)) { found = cur; break; }
    const depth = (() => { let d = 0; let n = cur; while (prev.get(n) !== null && prev.get(n) !== undefined) { n = prev.get(n); d++; if (d > maxDepth) break; } return d; })();
    if (depth >= maxDepth) continue;
    for (const inc of incoming[cur] ?? []) {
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
  while (n !== null && n !== undefined) {
    path.push(n);
    n = prev.get(n);
  }
  path.reverse();
  return path.map((node, idx) => (idx === 0 ? label(node) : `${label(node)} --${prevLabel.get(node) ?? '?'}-->`)).join(' ');
}

function reportTargets(title, predicate, maxTargets = 8) {
  const matches = [];
  for (let i = 0; i < N; i++) {
    if (predicate(i)) matches.push(i);
  }
  const totalBytes = matches.reduce((s, i) => s + nodeSelf[i], 0);
  console.log(`\n=== ${title}: ${matches.length} nodes, ${(totalBytes / 1024).toFixed(1)} KB self-size ===`);
  for (const t of matches.slice(0, maxTargets)) {
    console.log(`\n-- ${label(t)} (self ${nodeSelf[t]} B) --`);
    const p = shortestRetainerPath(t);
    console.log(p ?? '(no path to a GC root within depth limit)');
  }
  return matches.length;
}

reportTargets('JSArrayBufferData (native)', (i) => nodeTypes[nodeType[i]] === 'native' && (nodeName[i] ?? '').endsWith('JSArrayBufferData'), MAX_PATHS);
reportTargets("strings containing '1.2.826' (study UID)", (i) => nodeTypes[nodeType[i]] === 'string' && (nodeName[i] ?? '').includes('1.2.826'), MAX_PATHS);
reportTargets('DOMRectReadOnly (native)', (i) => nodeTypes[nodeType[i]] === 'native' && nodeName[i] === 'DOMRectReadOnly', 3);
