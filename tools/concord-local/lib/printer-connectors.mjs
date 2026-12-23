// How to talk to each family of 3D printer over the home network.
//
// Every connector answers the same four questions in the same words, so the
// rest of Concord never needs to know which printer it is:
//   status(p)              -> { state, file, progress, secondsLeft, nozzle, bed, loaded, message }
//   upload(p, file)        -> the name the printer stored the file under
//   start(p, name)         -> starts a stored file
//   control(p, action)     -> 'pause' | 'resume' | 'stop'
//
// state is one of idle | printing | paused | busy | finished | error.
// `p` carries { address, code, serial?, fetch }. The address and the
// code were typed in by the person at this computer; nothing here takes either
// from the server.
import { ToolError } from './grants.mjs';

const READ_MS = 8_000;
const UPLOAD_MS = 10 * 60_000;
const num = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const heat = (now, target) => (num(now) === null ? null : { now: num(now), target: num(target) });
const share = (v) => { const n = num(v); return n === null ? null : Math.min(1, Math.max(0, n)); };
const fail = (message, code = 'printer_error') => { throw new ToolError(code, message); };

/** One request to the printer. Never follows a redirect: the code must not leave for another address. */
async function ask(p, path, { method = 'GET', headers = {}, body, json, timeoutMs = READ_MS, allow = [] } = {}) {
  let res;
  try {
    res = await p.fetch(`${p.address}${path}`, {
      method, redirect: 'manual', signal: AbortSignal.timeout(timeoutMs),
      headers: { ...(json === undefined ? {} : { 'content-type': 'application/json' }), ...headers },
      ...(json === undefined ? (body === undefined ? {} : { body }) : { body: JSON.stringify(json) }),
    });
  } catch (err) {
    const slow = err?.name === 'TimeoutError' || err?.name === 'AbortError';
    fail(slow ? 'The printer did not answer in time. Check that it is on and on the same network as this computer.'
      : 'Could not reach the printer. Check that it is on and that its address has not changed.', 'printer_unreachable');
  }
  if (allow.includes(res.status)) return { status: res.status, headers: res.headers, data: null };
  if (res.status === 401 || res.status === 403) fail('The printer refused the access code. Add the printer again with the right one.', 'printer_denied');
  const text = await res.text().catch(() => '');
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = null; }
  if (res.status < 200 || res.status >= 300) fail(`The printer answered with an error (${res.status}).`);
  return { status: res.status, headers: res.headers, data };
}

const form = (field, file, extra = {}) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(extra)) f.append(k, v);
  f.append(field, new Blob([file.data], { type: 'application/octet-stream' }), file.name);
  return f;
};

// ── Klipper printers (Voron, RatRig, Sovol, many Creality and Elegoo, …) ─────
const KLIPPER_STATE = { standby: 'idle', printing: 'printing', paused: 'paused', complete: 'finished', cancelled: 'idle', error: 'error' };
const klipperAuth = (p) => (p.code ? { 'x-api-key': p.code } : {});
const klipper = {
  label: 'Klipper (Moonraker)',
  examples: 'Voron, RatRig, Sovol, and Creality or Elegoo models with Klipper',
  port: 7125,
  needs: { code: 'optional', codeName: 'API key' },
  accepts: ['gcode'],
  async status(p) {
    const r = await ask(p, '/printer/objects/query?webhooks&print_stats&virtual_sdcard&extruder&heater_bed', { headers: klipperAuth(p) });
    const s = r.data?.result?.status;
    if (!s) fail('The printer sent an answer Concord Local did not understand.');
    const ready = !s.webhooks?.state || s.webhooks.state === 'ready';
    const ps = s.print_stats || {};
    const progress = share(s.virtual_sdcard?.progress);
    const spent = num(ps.print_duration);
    return {
      state: ready ? KLIPPER_STATE[ps.state] || 'busy' : 'error',
      file: ps.filename || null, progress,
      secondsLeft: ps.state === 'printing' && progress > 0.02 && spent ? Math.round(spent / progress - spent) : null,
      nozzle: heat(s.extruder?.temperature, s.extruder?.target), bed: heat(s.heater_bed?.temperature, s.heater_bed?.target),
      loaded: null, message: ready ? ps.message || null : s.webhooks.state_message || 'The printer firmware is not ready.',
    };
  },
  async upload(p, file) {
    const r = await ask(p, '/server/files/upload', { method: 'POST', headers: klipperAuth(p), body: form('file', file, { root: 'gcodes' }), timeoutMs: UPLOAD_MS });
    return r.data?.result?.item?.path || r.data?.item?.path || file.name;
  },
  start: (p, name) => ask(p, `/printer/print/start?filename=${encodeURIComponent(name)}`, { method: 'POST', headers: klipperAuth(p) }),
  control: (p, action) => ask(p, `/printer/print/${action === 'stop' ? 'cancel' : action}`, { method: 'POST', headers: klipperAuth(p) }),
};

// ── OctoPrint (any USB printer with a Raspberry Pi) ──────────────────────────
const octoAuth = (p) => ({ 'x-api-key': p.code });
const octoprint = {
  label: 'OctoPrint',
  examples: 'any printer connected to a computer or Raspberry Pi running OctoPrint',
  port: 80,
  needs: { code: 'required', codeName: 'API key' },
  accepts: ['gcode'],
  async status(p) {
    // 409 is OctoPrint's way of saying the printer itself is not connected.
    const r = await ask(p, '/api/printer?exclude=sd', { headers: octoAuth(p), allow: [409] });
    if (r.status === 409) return { state: 'error', file: null, progress: null, secondsLeft: null, nozzle: null, bed: null, loaded: null, message: 'OctoPrint is running but the printer is not connected to it.' };
    const job = (await ask(p, '/api/job', { headers: octoAuth(p) })).data || {};
    const f = r.data?.state?.flags;
    if (!f) fail('OctoPrint sent an answer Concord Local did not understand.');
    const progress = num(job.progress?.completion);
    const done = f.operational && f.ready && progress !== null && progress >= 100;
    const t = r.data.temperature || {};
    return {
      state: f.error || f.closedOrError ? 'error' : f.paused ? 'paused' : f.pausing || f.cancelling || f.resuming ? 'busy' : f.printing ? 'printing' : done ? 'finished' : f.ready ? 'idle' : 'busy',
      file: job.job?.file?.name || null, progress: progress === null ? null : share(progress / 100), secondsLeft: num(job.progress?.printTimeLeft),
      nozzle: heat(t.tool0?.actual, t.tool0?.target), bed: heat(t.bed?.actual, t.bed?.target),
      loaded: null, message: f.error || f.closedOrError ? r.data.state.text || null : null,
    };
  },
  async upload(p, file) {
    const r = await ask(p, '/api/files/local', { method: 'POST', headers: octoAuth(p), body: form('file', file), timeoutMs: UPLOAD_MS });
    return r.data?.files?.local?.path || r.data?.files?.local?.name || file.name;
  },
  start: (p, name) => ask(p, `/api/files/local/${name.split('/').map(encodeURIComponent).join('/')}`, { method: 'POST', headers: octoAuth(p), json: { command: 'select', print: true } }),
  control: (p, action) => ask(p, '/api/job', { method: 'POST', headers: octoAuth(p), json: action === 'stop' ? { command: 'cancel' } : { command: 'pause', action } }),
};

// ── Prusa (PrusaLink) ────────────────────────────────────────────────────────
const PRUSA_STATE = { IDLE: 'idle', READY: 'idle', PRINTING: 'printing', PAUSED: 'paused', FINISHED: 'finished', STOPPED: 'idle', BUSY: 'busy', ERROR: 'error', ATTENTION: 'error' };
const prusaAuth = (p) => ({ 'x-api-key': p.code });
const prusalink = {
  label: 'Prusa (PrusaLink)',
  examples: 'Prusa MK4, MK3.9, MINI, XL and CORE One',
  port: 80,
  needs: { code: 'required', codeName: 'PrusaLink API key' },
  accepts: ['gcode', 'bgcode'],
  async status(p) {
    const { data } = await ask(p, '/api/v1/status', { headers: prusaAuth(p) });
    const s = data?.printer;
    if (!s) fail('The printer sent an answer Concord Local did not understand.');
    let file = null;
    if (data.job?.id != null) file = await ask(p, '/api/v1/job', { headers: prusaAuth(p) }).then((r) => r.data?.file?.display_name || r.data?.file?.name || null, () => null);
    return {
      state: PRUSA_STATE[s.state] || 'busy', file,
      progress: data.job ? share(num(data.job.progress) / 100) : null, secondsLeft: num(data.job?.time_remaining),
      nozzle: heat(s.temp_nozzle, s.target_nozzle), bed: heat(s.temp_bed, s.target_bed),
      loaded: null, message: s.state === 'ATTENTION' ? 'The printer needs you. Look at its screen.' : s.status_printer?.message && s.status_printer.ok === false ? s.status_printer.message : null,
    };
  },
  async upload(p, file) {
    await ask(p, `/api/v1/files/usb/${encodeURIComponent(file.name)}`, { method: 'PUT', headers: { ...prusaAuth(p), 'content-type': 'application/octet-stream', overwrite: '?1' }, body: file.data, timeoutMs: UPLOAD_MS });
    return file.name;
  },
  start: (p, name) => ask(p, `/api/v1/files/usb/${encodeURIComponent(name)}`, { method: 'POST', headers: prusaAuth(p) }),
  async control(p, action) {
    const id = (await ask(p, '/api/v1/status', { headers: prusaAuth(p) })).data?.job?.id;
    if (id == null) fail('Nothing is printing.', 'nothing_printing');
    return action === 'stop' ? ask(p, `/api/v1/job/${id}`, { method: 'DELETE', headers: prusaAuth(p) }) : ask(p, `/api/v1/job/${id}/${action}`, { method: 'PUT', headers: prusaAuth(p) });
  },
};

// ── FlashForge (Adventurer 5M family, AD5X, Creator 5 family) ────────────────
const FLASH_STATE = { ready: 'idle', printing: 'printing', heating: 'printing', calibrate_doing: 'printing', pause: 'paused', paused: 'paused', completed: 'finished', cancel: 'idle', error: 'error' };
async function flash(p, path, body = {}) {
  const { data } = await ask(p, path, { method: 'POST', json: { serialNumber: p.serial, checkCode: p.code, ...body } });
  if (data?.code === 0) return data;
  if (data?.code === -2) fail('The printer is not in LAN-only mode. Turn that on in its network settings, then try again.', 'printer_denied');
  if (data?.code === 1) fail(/SN/.test(data.message || '') ? 'The serial number does not match this printer.' : 'The printer refused the check code. Add the printer again with the code on its screen.', 'printer_denied');
  return fail(`The printer refused: ${String(data?.message || 'no reason given').slice(0, 120)}`);
}
const flashforge = {
  label: 'FlashForge',
  examples: 'Adventurer 5M and 5M Pro, AD5X, Creator 5 and Creator 5 Pro',
  port: 8898,
  needs: { code: 'required', codeName: 'check code', serial: true },
  accepts: ['gcode', '3mf'],
  async status(p) {
    const d = (await flash(p, '/detail')).detail;
    if (!d) fail('The printer sent an answer Concord Local did not understand.');
    const state = FLASH_STATE[String(d.status || '').toLowerCase()] || 'busy';
    const slots = d.matlStationInfo?.slotInfos;
    const loaded = Array.isArray(slots) && slots.length
      ? slots.filter((x) => x?.hasFilament).map((x) => ({ slot: x.slotId, type: x.materialName || null, color: x.materialColor || null }))
      : d.rightFilamentType ? [{ slot: 1, type: d.rightFilamentType, color: null }] : null;
    const running = ['printing', 'paused'].includes(state);
    const nozzle = Array.isArray(d.nozzleTemps) && d.nozzleTemps.length ? [Math.max(...d.nozzleTemps.map(Number)), d.nozzleTargetTemps ? Math.max(...d.nozzleTargetTemps.map(Number)) : null] : [d.rightTemp, d.rightTargetTemp];
    return {
      state, file: d.printFileName || null, progress: running || state === 'finished' ? share(d.printProgress) : null, secondsLeft: running ? num(d.estimatedTime) : null,
      nozzle: heat(...nozzle), bed: heat(d.platTemp, d.platTargetTemp), loaded,
      message: state === 'error' ? `The printer reports a fault${d.errorCode ? ` (${d.errorCode})` : ''}. Look at its screen.` : null,
    };
  },
  async upload(p, file) {
    const { data } = await ask(p, '/uploadGcode', {
      method: 'POST', timeoutMs: UPLOAD_MS, body: form('gcodeFile', file),
      headers: {
        serialNumber: p.serial, checkCode: p.code, fileSize: String(file.data.length), printNow: 'false', levelingBeforePrint: 'true',
        flowCalibration: 'false', useMatlStation: 'false', gcodeToolCnt: '0', materialMappings: 'W10=', // base64 of []
      },
    });
    if (data?.code !== 0) fail(`The printer did not take the file: ${String(data?.message || 'no reason given').slice(0, 120)}`);
    return file.name;
  },
  start: (p, name) => flash(p, '/printGcode', { fileName: name, levelingBeforePrint: true, flowCalibration: false, useMatlStation: false, gcodeToolCnt: 0, materialMappings: [] }),
  control: (p, action) => flash(p, '/control', { payload: { cmd: 'jobCtl_cmd', args: { jobID: '', action: { pause: 'pause', resume: 'continue', stop: 'cancel' }[action] } } }),
};

export const CONNECTORS = Object.freeze({ klipper, octoprint, prusalink, flashforge });

/** "192.168.1.50" or "http://voron.local:7125/" -> the base address to call. */
export function printerAddress(kind, raw) {
  const text = String(raw || '').trim();
  let url;
  try { url = new URL(/^https?:\/\//i.test(text) ? text : `http://${text}`); } catch { throw new ToolError('bad_printer', `"${text}" is not a printer address. Use its IP address, like 192.168.1.50.`); }
  if (url.username || url.password) throw new ToolError('bad_printer', 'Leave the password out of the address. You will be asked for it.');
  const port = url.port || (/^https:/i.test(url.protocol) || /:\d+(\/|$)/.test(text.replace(/^https?:\/\//i, '')) ? '' : String(CONNECTORS[kind].port));
  return `${url.protocol}//${url.hostname}${port && port !== '80' ? `:${port}` : ''}${url.pathname.replace(/\/+$/, '')}`;
}
