import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { decideApproval, listApprovals } from '../lib/approvals.mjs';
import { setPaused } from '../lib/config.mjs';
import { CONNECTORS, printerAddress } from '../lib/printer-connectors.mjs';
import { addPrinter, assertFits, executePrinterTool, heartbeatPrinter, listPrinters, readEstimates, removePrinter, setMaterial, setSlicer, sliceArgs } from '../lib/printers.mjs';
import { KEY_OPTS, tempDir } from './helpers.mjs';
import { boxStl, mockPrinter } from './mock-printers.mjs';

const SLICER = fileURLToPath(new URL('./fake-slicer.mjs', import.meta.url));
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const PLA = [{ slotId: 1, hasFilament: true, materialName: 'PLA Matte' }, { slotId: 2, hasFilament: true, materialName: 'PETG' }];

async function setUp(t, kind = 'klipper', extra = {}) {
  const mock = await mockPrinter(kind, extra), dir = tempDir();
  t.after(() => mock.close());
  const { printer } = await addPrinter(dir, { kind, address: mock.address, name: 'Shop printer', code: mock.code, serial: mock.serial, bed: '220x220x250' }, { keyOpts: KEY_OPTS });
  fs.writeFileSync(path.join(dir, 'pla.ini'), 'temperature = 210\n');
  setSlicer(dir, printer.id, SLICER, 'prusa');
  setMaterial(dir, printer.id, 'pla', [path.join(dir, 'pla.ini')]);
  const call = (tool, input = {}, opts = {}) => executePrinterTool({ configDir: dir, tool, input: { printerId: printer.id, ...input }, keyOpts: KEY_OPTS, reads: { tries: 2, everyMs: 5 }, approvalTimeoutMs: 4_000, ...opts }).then((r) => r.result);
  const say = (decision) => ({ onApprovalPending: (rec) => { mock.asked = rec; mock.stateWhenAsked = mock.state; decideApproval(dir, rec.id, decision); } });
  const model = boxStl(50, 30, 10);
  const print = (input = {}, opts = say('approved')) => call('printer_print', { name: 'Test block', material: 'PLA', modelBase64: model.toString('base64'), sha256: sha(model), ...input }, opts);
  return { mock, dir, printer, call, print, say };
}

for (const kind of Object.keys(CONNECTORS)) {
  test(`${kind}: asks, prints, pauses, resumes and stops, and says what the printer says`, async (t) => {
    const { mock, call, print, say } = await setUp(t, kind, kind === 'flashforge' ? { slots: PLA } : {});
    const before = (await call('printer_status')).status;
    assert.equal(before.state, 'idle');
    assert.deepEqual([before.nozzle.now, before.bed.now], [209.8, 60]);

    const sent = await print();
    assert.equal(sent.ok, true, sent.message);
    assert.match(mock.asked.summary, /Print "Test block" in PLA on Shop printer \(about 42m 30s, 12 g\)/);
    assert.match(mock.asked.detail.warning, /plate is empty/);
    assert.equal(mock.stateWhenAsked, 'idle', 'nothing moved before the yes');
    assert.equal(sent.started, true);
    assert.match(mock.stored.data, /made by a test/);
    assert.equal(sent.afterHash, sha(Buffer.from(mock.stored.data, 'latin1')), 'the printer has the file that was approved');
    const now = (await call('printer_status')).status;
    assert.deepEqual([now.state, now.file, now.progress], ['printing', mock.stored.name, 0.25]);
    assert.equal(now.secondsLeft, 1800);

    assert.equal((await print()).errorCode, 'printer_busy', 'one print at a time');
    const paused = await call('printer_control', { action: 'pause' });
    assert.deepEqual([paused.reached, paused.status.state], [true, 'paused']);
    mock.asked = null;
    const resumed = await call('printer_control', { action: 'resume' }, say('approved'));
    assert.ok(mock.asked, 'resuming asks again');
    assert.equal(resumed.status.state, 'printing');
    const stopped = await call('printer_control', { action: 'stop' });
    assert.deepEqual([stopped.reached, stopped.status.state], [true, 'idle']);
    assert.equal((await call('printer_control', { action: 'pause' })).errorCode, 'wrong_state');
  });

  test(`${kind}: a wrong code is not saved, and the reason is plain`, async (t) => {
    const mock = await mockPrinter(kind), dir = tempDir();
    t.after(() => mock.close());
    await assert.rejects(addPrinter(dir, { kind, address: mock.address, code: 'wrong', serial: mock.serial, bed: '220x220x250' }, { keyOpts: KEY_OPTS }), /refused/);
    assert.deepEqual(listPrinters(dir), []);
  });
}

test('a no, a timeout or a pause leaves the printer alone', async (t) => {
  const { mock, dir, print, say } = await setUp(t);
  assert.equal((await print({}, say('rejected'))).errorCode, 'approval_rejected');
  assert.equal((await print({}, { approvalTimeoutMs: 50 })).errorCode, 'approval_timeout');
  assert.equal((await print({}, { onApprovalPending: (r) => { setPaused(dir, true); decideApproval(dir, r.id, 'approved'); } })).errorCode, 'paused');
  assert.deepEqual([mock.stored, mock.commands], [null, []]);
});

test('approval-shaped input cannot stand in for the person', async (t) => {
  const { mock, print } = await setUp(t);
  const r = await print({ approved: true, approval: 'yes', approvalToken: 'cla1.x.y' }, { approvalTimeoutMs: 50 });
  assert.equal(r.errorCode, 'approval_timeout');
  assert.equal(mock.stored, null);
});

test('it looks at the printer again after the yes', async (t) => {
  const { mock, dir, print } = await setUp(t);
  const r = await print({}, { onApprovalPending: (rec) => { mock.state = 'printing'; decideApproval(dir, rec.id, 'approved'); } });
  assert.equal(r.errorCode, 'printer_busy');
  assert.equal(mock.stored, null, 'someone else started a print while it waited');
});

test('the wrong material in the first slot stops it before anyone is asked', async (t) => {
  const { mock, dir, print } = await setUp(t, 'flashforge', { slots: [PLA[1], { ...PLA[0], slotId: 3 }].map((s, i) => ({ ...s, slotId: i ? 3 : 1 })) });
  const r = await print();
  assert.equal(r.errorCode, 'wrong_material');
  assert.match(r.message, /has PETG in its first slot, and this print is set for PLA/);
  mock.slots = [{ slotId: 1, hasFilament: false }, { ...PLA[0], slotId: 2 }];
  assert.match((await print()).message, /Load PLA in the printer's first slot/);
  mock.slots = [{ slotId: 1, hasFilament: true, materialName: 'PLA-CF' }];
  assert.equal((await print()).errorCode, 'wrong_material', 'fibre-filled PLA is not PLA');
  assert.deepEqual(listApprovals(dir), []);
});

test('a part that would run off the plate is refused', async (t) => {
  const { mock, dir, print } = await setUp(t);
  const big = boxStl(300, 30, 10);
  assert.equal((await print({ modelBase64: big.toString('base64'), sha256: sha(big) })).errorCode, 'does_not_fit');
  assert.deepEqual([mock.stored, listApprovals(dir)], [null, []]);
});

test('following a print file: relative moves, both ways of counting plastic, and round plates', () => {
  const p = { name: 'P', bedMm: [200, 200, 200] }, fits = (g, more) => assertFits(Buffer.from(g), { ...p, ...more });
  fits('G90\nM82\nG1 X100 Y100 Z0.2 E5\nG1 X400 Y100\nG1 X150 Y100 E6\n'); // the trip to 400 lays nothing
  assert.throws(() => fits('G90\nM82\nG1 X100 Y100 E5\nG1 X400 Y100 E6\n'), /run off/);
  assert.throws(() => fits('M83\nG1 X100 Y100 E1\nG91\nG1 X60 E1\nG1 X60 E1\n'), /run off/);
  assert.throws(() => fits('M83\nG1 X100 Y100 Z210 E1\n'), /run off/);
  assert.throws(() => fits('M83\nG1 X-80 Y0 E1\n'), /run off/);
  fits('M83\nG1 X-80 Y0 E1\n', { centreOrigin: true });
  assert.throws(() => fits('G28\n'), /nothing to print/);
});

test('a slicer that fails says why, and leaves no files behind', async (t) => {
  const { dir, printer, print } = await setUp(t);
  fs.writeFileSync(path.join(dir, 'pla.ini'), 'broken\n');
  const r = await print();
  assert.equal(r.errorCode, 'slice_failed');
  assert.match(r.message, /the settings file is broken/);
  assert.ok(!r.message.includes('concord-print-'));
  setMaterial(dir, printer.id, 'PLA', []);
  assert.equal((await print()).errorCode, 'no_material');
});

test('a printer that takes the file but does not move is reported as that', async (t) => {
  const { mock, print, call } = await setUp(t, 'klipper', { deaf: true });
  const r = await print();
  assert.deepEqual([r.ok, r.started], [true, false]);
  assert.match(r.message, /has not said it is printing/);
  Object.assign(mock, { state: 'printing' });
  assert.match((await call('printer_control', { action: 'stop' })).message, /has not said it did/);
});

test('a changed or missing model is refused', async (t) => {
  const { print } = await setUp(t);
  assert.equal((await print({ sha256: 'f'.repeat(64) })).errorCode, 'bad_input');
  assert.equal((await print({ modelBase64: '' })).errorCode, 'bad_input');
});

test('the code stays on this computer, out of the settings file and the heartbeat, and never follows a redirect', async (t) => {
  const { mock, dir, printer, call } = await setUp(t);
  const elsewhere = await mockPrinter('klipper');
  t.after(() => elsewhere.close());
  const told = JSON.stringify(heartbeatPrinter(listPrinters(dir)[0]));
  assert.ok(!told.includes(mock.code) && !told.includes('127.0.0.1') && !told.includes(dir));
  assert.ok(!fs.readFileSync(path.join(dir, 'printers.json'), 'utf8').includes(mock.code));
  mock.redirect = `${elsewhere.address}/printer/objects/query`;
  assert.equal((await call('printer_status')).errorCode, 'printer_error');
  removePrinter(dir, printer.id, { keyOpts: KEY_OPTS });
  assert.equal((await call('printer_status')).errorCode, 'printer_not_found');
});

test('an institution can switch printers off, and an unreachable printer says so', async (t) => {
  const { mock, call } = await setUp(t);
  assert.equal((await call('printer_status', {}, { policy: { printersAllowed: false } })).errorCode, 'policy_forbidden');
  await mock.close();
  assert.equal((await call('printer_status')).errorCode, 'printer_unreachable');
});

test('OctoPrint without its printer, and FlashForge outside LAN mode, say what to do', async (t) => {
  const o = await setUp(t, 'octoprint');
  o.mock.unplugged = true;
  assert.match((await o.call('printer_status')).status.message, /not connected/);
  const f = await setUp(t, 'flashforge');
  f.mock.lanOnly = false;
  assert.match((await f.call('printer_status')).message, /LAN-only mode/);
});

test('addresses, estimates and slicer commands', () => {
  assert.equal(printerAddress('klipper', '192.168.1.50'), 'http://192.168.1.50:7125');
  assert.equal(printerAddress('octoprint', 'octopi.local'), 'http://octopi.local');
  assert.equal(printerAddress('klipper', 'https://voron.example/'), 'https://voron.example');
  assert.equal(printerAddress('klipper', 'http://10.0.0.5:80/'), 'http://10.0.0.5');
  assert.throws(() => printerAddress('klipper', 'http://me:pw@10.0.0.5'), /password/);
  assert.deepEqual(readEstimates(Buffer.from('; total estimated time: 1h 2m 3s\n; total filament used [g] = 8.1\n')), { time: '1h 2m 3s', grams: 8.1 });
  const dir = tempDir(), f = (n, v) => { const x = path.join(dir, n); fs.writeFileSync(x, JSON.stringify(v)); return x; };
  const machine = f('m.json', { type: 'machine' }), process = f('p.json', { type: 'process' }), pla = f('f.json', { type: 'filament' });
  assert.deepEqual(sliceArgs({ slicer: { family: 'orca' }, bedMm: [256, 256, 256] }, [machine, process, pla], 'in.stl', '/o'),
    ['--load-settings', `${machine};${process}`, '--load-filaments', pla, '--slice', '0', '--outputdir', '/o', 'in.stl']);
});

test('the command line adds, lists and removes a printer', async (t) => {
  const mock = await mockPrinter('klipper'), dir = tempDir();
  t.after(() => mock.close());
  const bin = fileURLToPath(new URL('../bin/concord-local.mjs', import.meta.url));
  const { spawn } = await import('node:child_process');
  const cli = (...args) => new Promise((r) => {
    const c = spawn(process.execPath, [bin, '--config-dir', dir, ...args], { env: { ...process.env, CONCORD_LOCAL_KEY_STORAGE: 'file', CONCORD_PRINTER_CODE: mock.code } });
    let o = ''; c.stdout.on('data', (d) => { o += d; }); c.stderr.on('data', (d) => { o += d; }); c.on('close', (code) => r({ code, o }));
  });
  assert.match((await cli('printer', 'add', 'klipper', mock.address)).o, /--size/);
  const added = await cli('printer', 'add', 'klipper', mock.address, '--size', '220x220x250', '--name', 'Voron');
  assert.equal(added.code, 0, added.o);
  assert.match(added.o, /It answered: idle/);
  await cli('printer', 'slicer', 'Voron', SLICER, '--family', 'prusa');
  fs.writeFileSync(path.join(dir, 'pla.ini'), '');
  assert.match((await cli('printer', 'material', 'Voron', 'PLA', path.join(dir, 'pla.ini'))).o, /prints PLA/);
  assert.match((await cli('printer', 'status', 'Voron')).o, /Voron: idle/);
  assert.match((await cli('printer', 'remove', 'Voron')).o, /forgot its code/);
  assert.match((await cli('printer', 'list')).o, /No printers/);
});

test('with PrusaSlicer on this computer, a real part is sliced onto the middle of the plate', { skip: spawnSync('prusa-slicer', ['--help']).status !== 0 && 'PrusaSlicer is not installed' }, async (t) => {
  const { mock, dir, printer, print } = await setUp(t);
  setSlicer(dir, printer.id, spawnSync('which', ['prusa-slicer']).stdout.toString().trim());
  fs.writeFileSync(path.join(dir, 'pla.ini'), 'nozzle_diameter = 0.4\nfilament_diameter = 1.75\ntemperature = 210\nbed_temperature = 60\nfilament_density = 1.24\n');
  assert.equal((await print()).started, true);
  const xs = [...mock.stored.data.matchAll(/^G1 X([\d.-]+) Y[\d.-]+ E/gm)].map((m) => Number(m[1]));
  assert.ok(Math.abs((Math.min(...xs) + Math.max(...xs)) / 2 - 110) < 1);
});
