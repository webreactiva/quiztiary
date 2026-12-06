#!/usr/bin/env node
// Turns rubric verdicts into the harness score.
// Usage: node score.mjs verdicts.json [--md]
// Input: { "repo": "name", "checks": [ { "id": "permissions.policy", "status": "pass|warn|fail|na|info",
//          "evidence": ["…"], "fix": "…", "security": false } ] }
// Weights, severities and indices live here, not in the input, so the same verdicts always give the same score.

import { readFileSync } from 'node:fs';

const INDICES = [
  { id: 'intent', name: 'Intent', weight: 16 },
  { id: 'context', name: 'Context', weight: 12 },
  { id: 'permissions', name: 'Permissions', weight: 16 },
  { id: 'loop', name: 'Loop', weight: 16 },
  { id: 'parallel', name: 'Parallel', weight: 8 },
  { id: 'verification', name: 'Verification', weight: 18 },
  { id: 'delivery', name: 'Delivery', weight: 14 },
];

// id: [weight inside its index, severity when it fails]
const CHECKS = {
  'intent.brief': [4, 'critical'], 'intent.single-source': [2, 'medium'], 'intent.commands': [3, 'high'], 'intent.boundaries': [3, 'high'], 'intent.map': [3, 'medium'],
  'context.budget': [3, 'medium'], 'context.links': [3, 'medium'], 'context.freshness': [2, 'medium'], 'context.skills': [2, 'low'], 'context.noise': [2, 'low'],
  'permissions.valid-config': [4, 'high'], 'permissions.policy': [4, 'high'], 'permissions.hooks': [3, 'medium'], 'permissions.sandbox': [2, 'medium'], 'permissions.secrets': [4, 'high'], 'permissions.mcp': [2, 'medium'],
  'loop.verify': [5, 'critical'], 'loop.runnable': [3, 'high'], 'loop.types': [3, 'medium'], 'loop.lint': [3, 'medium'], 'loop.reproducible': [2, 'medium'],
  'parallel.isolation': [3, 'medium'], 'parallel.state': [2, 'low'], 'parallel.boundaries': [2, 'low'], 'parallel.subagents': [1, 'low'],
  'verification.tests': [6, 'critical'], 'verification.e2e': [3, 'medium'], 'verification.quality': [3, 'high'], 'verification.oracle': [4, 'high'], 'verification.review': [2, 'low'],
  'delivery.ci': [6, 'critical'], 'delivery.deploy': [3, 'high'], 'delivery.pr-template': [1, 'low'], 'delivery.dependencies': [2, 'low'], 'delivery.observability': [2, 'medium'],
};
const LEVELS = [
  { n: 0, name: 'By hand', min: 0 }, { n: 1, name: 'Autocomplete', min: 25 }, { n: 2, name: 'Pairing', min: 45 },
  { n: 3, name: 'You review every diff', min: 63 }, { n: 4, name: 'You hand off whole tasks', min: 78 }, { n: 5, name: 'Factory', min: 90 },
];
const SEV = { critical: 0, high: 1, medium: 2, low: 3 };

const [, , inFile, ...flags] = process.argv;
if (!inFile) { console.error('Usage: node score.mjs verdicts.json [--md]'); process.exit(2); }
const input = JSON.parse(readFileSync(inFile, 'utf8'));
const errors = [];
const checks = (input.checks ?? []).map((c) => {
  const def = CHECKS[c.id];
  if (!def) { errors.push(`unknown id: ${c.id}`); return null; }
  if (!['pass', 'warn', 'fail', 'na', 'info'].includes(c.status)) errors.push(`${c.id}: invalid status "${c.status}"`);
  return { ...c, index: c.id.split('.')[0], weight: def[0], severity: def[1], evidence: c.evidence ?? [] };
}).filter(Boolean);
const missing = Object.keys(CHECKS).filter((id) => !checks.some((c) => c.id === id));
if (missing.length) errors.push(`missing verdicts: ${missing.join(', ')}`);
if (errors.length) { console.error(`Incomplete verdicts:\n- ${errors.join('\n- ')}`); process.exit(1); }

const byId = new Map(checks.map((c) => [c.id, c]));
const st = (id) => byId.get(id)?.status;

// Index score: pass = 100 %, warn = 50 %, fail = 0; na and info do not count.
const indices = INDICES.map((ix) => {
  const cs = checks.filter((c) => c.index === ix.id && ['pass', 'warn', 'fail'].includes(c.status));
  const possible = cs.reduce((a, c) => a + c.weight, 0);
  const earned = cs.reduce((a, c) => a + (c.status === 'pass' ? c.weight : c.status === 'warn' ? c.weight / 2 : 0), 0);
  return { ...ix, possible, score: possible ? Math.round((earned / possible) * 100) : null };
});
const scored = indices.filter((i) => i.score !== null);
const totalW = scored.reduce((a, i) => a + i.weight, 0);
const base = totalW ? Math.round(scored.reduce((a, i) => a + i.score * i.weight, 0) / totalW) : 0;

// Penalty: −5 per failed critical foundation, −15 per security blocker; at most −20.
// Without it a repository that leaks keys still shows a comfortable score.
const isSecurity = (c) => c.status === 'fail' && c.security === true;
const penalized = checks.filter((c) => c.status === 'fail' && (c.severity === 'critical' || c.security === true));
const rawPenalty = penalized.reduce((a, c) => a + (isSecurity(c) ? 15 : 5), 0);
const penalty = Math.min(20, rawPenalty);
const overall = Math.max(0, base - penalty);

// Caps: a score alone cannot buy a level the weakest link does not support.
const ixScore = (id) => indices.find((i) => i.id === id)?.score ?? 100;
function capsFor(level) {
  const caps = [];
  if (level >= 2 && st('intent.brief') === 'fail' && st('loop.verify') === 'fail') caps.push({ to: 1, by: ['intent.brief', 'loop.verify'], why: 'Neither instructions for the agent nor a way to check its work.' });
  if (level >= 3) {
    const by = ['intent.brief', 'verification.tests', 'delivery.ci'].filter((id) => st(id) === 'fail');
    const sec = checks.filter(isSecurity).map((c) => c.id);
    if (by.length || sec.length) caps.push({ to: 2, by: [...by, ...sec], why: 'Handing off whole tasks needs a brief, tests and CI, and no security blocker (committed secret, bypassed permissions).' });
  }
  if (level >= 4) {
    const by = [];
    if (ixScore('intent') < 60) by.push('Intent < 60');
    if (ixScore('permissions') < 60) by.push('Permissions < 60');
    if (ixScore('context') < 50) by.push('Context < 50');
    if (ixScore('loop') < 70) by.push('Loop < 70');
    if (ixScore('verification') < 70) by.push('Verification < 70');
    if (st('delivery.ci') !== 'pass') by.push('delivery.ci');
    if (st('permissions.policy') === 'fail') by.push('permissions.policy');
    if (st('verification.quality') === 'fail') by.push('verification.quality');
    if (by.length) caps.push({ to: 3, by, why: 'Unattended work needs clear rules, a versioned permission policy, strong verification and CI on every PR.' });
  }
  if (level >= 5) {
    const by = [];
    if (st('verification.oracle') !== 'pass') by.push('verification.oracle');
    if (ixScore('parallel') < 70) by.push('Parallel < 70');
    if (ixScore('delivery') < 80) by.push('Delivery < 80');
    if (ixScore('permissions') < 75) by.push('Permissions < 75');
    if (ixScore('verification') < 85) by.push('Verification < 85');
    if (by.length) caps.push({ to: 4, by, why: 'A factory needs tests the agent cannot touch, isolation between agents and a hardened delivery path.' });
  }
  return caps;
}
const rawLevel = [...LEVELS].reverse().find((l) => overall >= l.min).n;
const caps = capsFor(rawLevel);
const level = Math.min(rawLevel, ...caps.map((c) => c.to));
const next = LEVELS[level + 1];
const nextGates = next ? capsFor(next.n).filter((c) => c.to < next.n).flatMap((c) => c.by) : [];

// Impact: points the overall score gains if this check alone turns to pass.
for (const c of checks) {
  if (c.status !== 'fail' && c.status !== 'warn') continue;
  const ix = indices.find((i) => i.id === c.index);
  const missingW = c.status === 'fail' ? c.weight : c.weight / 2;
  let impact = ix.possible ? (missingW / ix.possible) * 100 * (ix.weight / totalW) : 0;
  // Fixing a penalized failure also lifts its share of the penalty (under the 20-point cap).
  if (penalized.includes(c)) impact += penalty - Math.min(20, rawPenalty - (isSecurity(c) ? 15 : 5));
  c.impact = Math.round(impact * 10) / 10;
  c.unblocks = nextGates.some((g) => g === c.id || g.startsWith(`${ix.name} `));
}
// Order: security, failed criticals, next-level gates, then severity (a warning counts one step lower), then points.
const effSev = (c) => SEV[c.severity] + (c.status === 'warn' ? 1 : 0);
const rank = (c) => (isSecurity(c) ? 0 : c.status === 'fail' && c.severity === 'critical' ? 1 : c.unblocks ? 2 : 3);
const priorities = checks.filter((c) => c.status === 'fail' || c.status === 'warn')
  .sort((a, b) => rank(a) - rank(b) || effSev(a) - effSev(b) || b.impact - a.impact || (a.status === 'fail' ? -1 : 1));

const result = {
  repo: input.repo ?? null, overall, base, penalty, penalizedBy: penalized.map((c) => c.id),
  level, levelName: LEVELS[level].name, rawLevel, caps,
  next: next ? { level: next.n, name: next.name, scoreNeeded: next.min, pointsMissing: Math.max(0, next.min - overall), gates: nextGates } : null,
  indices: indices.map(({ id, name, weight, score }) => ({ id, name, weight, score })),
  priorities: priorities.map((c) => ({ id: c.id, status: c.status, severity: c.severity, impact: c.impact, unblocks: c.unblocks, evidence: c.evidence, fix: c.fix })),
  checks: checks.map(({ id, status, severity, weight, evidence, fix, impact }) => ({ id, status, severity, weight, impact, evidence, fix })),
};
if (!flags.includes('--md')) { process.stdout.write(JSON.stringify(result, null, 2)); process.exit(0); }

const bar = (s) => (s === null ? '  n/a' : `${'█'.repeat(Math.round(s / 5))}${'░'.repeat(20 - Math.round(s / 5))} ${String(s).padStart(3)}`);
const icon = { pass: '✔', warn: '▲', fail: '✘', na: '–', info: 'ℹ' };
const L = [];
L.push(`# Harness of ${result.repo ?? 'this repository'}: ${overall}/100 · Level ${level} (${LEVELS[level].name})`, '');
L.push(penalty ? `= ${base} from the indices − ${penalty} for critical failures (${result.penalizedBy.join(', ')})` : 'No critical-failure penalty.', '');
if (caps.some((c) => c.to < rawLevel)) L.push(`The score alone would be Level ${rawLevel}; held back by:`, ...caps.filter((c) => c.to < rawLevel).map((c) => `- Capped at ${c.to}: ${c.why} (${c.by.join(', ')})`), '');
if (result.next) L.push(`**Next: Level ${result.next.level} (${result.next.name})** · needs ${result.next.scoreNeeded} (${result.next.pointsMissing} to go)${result.next.gates.length ? ` and clearing: ${result.next.gates.join(', ')}` : ''}`, '');
L.push('```', ...result.indices.map((i) => `${i.name.padEnd(13)} ${bar(i.score)}   (weight ${i.weight})`), '```', '');
L.push('## Fix first', '');
priorities.slice(0, 7).forEach((c, k) => {
  L.push(`${k + 1}. **${c.id}** ${icon[c.status]} ${c.severity} · +${c.impact} pts${c.unblocks ? ' · unblocks the next level' : ''}`);
  for (const e of c.evidence.slice(0, 3)) L.push(`   - ${e}`);
  if (c.fix) L.push(`   - **Fix:** ${c.fix}`);
});
L.push('', '## By index', '');
for (const ix of indices) {
  L.push(`### ${ix.name}: ${ix.score ?? 'n/a'}`, '');
  for (const c of checks.filter((x) => x.index === ix.id)) L.push(`- ${icon[c.status]} \`${c.id}\`${c.impact ? ` (+${c.impact})` : ''}: ${c.evidence[0] ?? ''}`);
  L.push('');
}
process.stdout.write(L.join('\n'));
