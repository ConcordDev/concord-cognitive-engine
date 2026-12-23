#!/usr/bin/env node
// Stands in for PrusaSlicer in tests: reads the model it was given and writes a
// print file around the middle it was told, exactly as wide as the model.
import fs from 'node:fs';

const args = process.argv.slice(2), after = (k) => args[args.indexOf(k) + 1];
const stl = fs.readFileSync(args.at(-1)), settings = fs.readFileSync(after('--load'), 'utf8');
if (/broken/.test(settings)) { console.error('error: the settings file is broken'); process.exit(1); }
const lo = [1e9, 1e9], hi = [-1e9, -1e9];
for (let t = 0; t < stl.readUInt32LE(80); t += 1) for (let v = 1; v <= 3; v += 1) for (let k = 0; k < 2; k += 1) { const n = stl.readFloatLE(84 + 50 * t + 12 * v + 4 * k); lo[k] = Math.min(lo[k], n); hi[k] = Math.max(hi[k], n); }
const [cx, cy] = after('--center').split(',').map(Number), w = (hi[0] - lo[0]) / 2, d = (hi[1] - lo[1]) / 2;
fs.writeFileSync(after('--output'), `; made by a test\nG90\nM83\nG1 Z0.2 F600\nG1 X${cx - w} Y${cy - d}\nG1 X${cx + w} Y${cy - d} E1\nG1 X${cx + w} Y${cy + d} E1\nG1 X${cx - w} Y${cy + d} E1\n; filament used [g] = 12.40\n; estimated printing time (normal mode) = 42m 30s\n`);
