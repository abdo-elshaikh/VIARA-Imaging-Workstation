/**
 * heap-snapshot-lib.mjs — V8 .heapsnapshot aggregation helpers, shared
 * by wave6-heap-diff.mjs (capture + diff) and wave6-heap-parse.mjs
 * (re-parse snapshots already on disk).
 *
 * Format note: in the .heapsnapshot JSON the top-level `nodes` array
 * holds ONLY node records (node_fields per node); edges live in a
 * separate top-level `edges` array. Stride nodeFieldCount per node —
 * never walk edges inline, or every node after the first misaligns
 * (the first version of this code did exactly that: 300k nodes in
 * `undefined:undefined`, NaN self-sizes).
 */
import fs from 'node:fs';

/**
 * Aggregate a .heapsnapshot file by (node type, name): { count, selfSize }.
 * Also counts string nodes whose value contains any of the given
 * needle substrings (retained-content probe, e.g. study UIDs).
 */
export function aggregateSnapshot(file, needles) {
  const snap = JSON.parse(fs.readFileSync(file, 'utf8'));
  const meta = snap.snapshot.meta;
  const nodeFields = meta.node_fields;
  const nodeTypes = meta.node_types[0];
  const typeIdx = nodeFields.indexOf('type');
  const nameIdx = nodeFields.indexOf('name');
  const selfSizeIdx = nodeFields.indexOf('self_size');
  const nodeFieldCount = nodeFields.length;
  const strings = snap.strings;
  const nodes = snap.nodes;
  if (nodes.length !== snap.snapshot.node_count * nodeFieldCount) {
    throw new Error(`unexpected nodes layout in ${file}: length ${nodes.length} != ${snap.snapshot.node_count} * ${nodeFieldCount}`);
  }
  const byKey = new Map();
  const needleHits = new Map(needles.map((n) => [n, 0]));
  let nodeCount = 0;
  let totalSelf = 0;
  for (let i = 0; i < snap.snapshot.node_count; i++) {
    const pos = i * nodeFieldCount;
    const type = nodeTypes[nodes[pos + typeIdx]];
    const name = strings[nodes[pos + nameIdx]];
    const selfSize = nodes[pos + selfSizeIdx];
    nodeCount++;
    totalSelf += selfSize;
    const key = `${type}:${name}`;
    const cur = byKey.get(key) ?? { count: 0, selfSize: 0 };
    cur.count++;
    cur.selfSize += selfSize;
    byKey.set(key, cur);
    if (type === 'string') {
      for (const needle of needles) {
        if (name.includes(needle)) needleHits.set(needle, needleHits.get(needle) + 1);
      }
    }
  }
  return { byKey, nodeCount, totalSelf, needleHits };
}

export function diffAggregates(before, after) {
  const rows = [];
  const keys = new Set([...before.byKey.keys(), ...after.byKey.keys()]);
  for (const key of keys) {
    const b = before.byKey.get(key) ?? { count: 0, selfSize: 0 };
    const a = after.byKey.get(key) ?? { count: 0, selfSize: 0 };
    const dCount = a.count - b.count;
    const dBytes = a.selfSize - b.selfSize;
    if (dCount !== 0 || dBytes !== 0) rows.push({ key, dCount, dBytes, before: b.count, after: a.count });
  }
  return rows;
}

/** Print the standard diff report for two aggregates. */
export function reportDiff(before, after) {
  console.log(`before: ${before.nodeCount} nodes, ${(before.totalSelf / 1048576).toFixed(1)} MB self-size`);
  console.log(`after:  ${after.nodeCount} nodes, ${(after.totalSelf / 1048576).toFixed(1)} MB self-size`);
  console.log(`node delta: ${after.nodeCount - before.nodeCount} nodes, self-size delta: ${((after.totalSelf - before.totalSelf) / 1048576).toFixed(2)} MB`);
  const rows = diffAggregates(before, after);
  const byCount = [...rows].sort((a, b) => b.dCount - a.dCount).filter((r) => r.dCount > 0).slice(0, 25);
  console.log('--- top retained growth by COUNT (after - before) ---');
  for (const r of byCount) console.log(`  +${r.dCount} x ${r.key} (${r.before} -> ${r.after}, bytes ${r.dBytes >= 0 ? '+' : ''}${r.dBytes})`);
  const byBytes = [...rows].sort((a, b) => b.dBytes - a.dBytes).filter((r) => r.dBytes > 0).slice(0, 25);
  console.log('--- top retained growth by SELF-SIZE BYTES (after - before) ---');
  for (const r of byBytes) console.log(`  +${(r.dBytes / 1024).toFixed(1)} KB  ${r.key} (count ${r.dCount >= 0 ? '+' : ''}${r.dCount})`);
  return rows;
}
