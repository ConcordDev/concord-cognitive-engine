// quantum-003 pin — quantum.simulateCircuit / analyzeCircuit must be
// governed by the domain-file handlers (server/domains/quantum.js),
// whose {circuit} input and ProbEntry/Bloch result shape the lens
// renders. Pristine behaviour: server.js re-registers both actions
// inline after domains/index.js, shadowing the domain handlers with
// the compute module's shape — H|0> renders NaN% amplitudes and a
// blank Bloch panel.
import { test } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';

const server = readFileSync(new URL('../server.js', import.meta.url), 'utf8');
const domain = readFileSync(new URL('../domains/quantum.js', import.meta.url), 'utf8');

test('domain handlers govern quantum simulate/analyze', () => {
  assert.doesNotMatch(server, /registerLensAction\('quantum', 'simulateCircuit'/, 'no inline simulateCircuit shadow');
  assert.doesNotMatch(server, /registerLensAction\('quantum', 'analyzeCircuit'/, 'no inline analyzeCircuit shadow');
  assert.match(domain, /registerLensAction\("quantum", "simulateCircuit"/, 'domain simulateCircuit registered');
  assert.match(domain, /registerLensAction\("quantum", "analyzeCircuit"/, 'domain analyzeCircuit registered');
  assert.match(domain, /bloch: blochVectors\(/, 'domain result carries Bloch vectors');
});
