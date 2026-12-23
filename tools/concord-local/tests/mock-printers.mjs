// Small stand-ins for each printer family, answering over real HTTP the way the
// family's own documentation says it does. They keep state, so a test can see
// whether the printer really started, paused or stopped.
import http from 'node:http';

const read = async (req) => { const c = []; for await (const x of req) c.push(x); return Buffer.concat(c); };
/** The file inside a multipart upload. */
function upload(req, raw, field) {
  const text = raw.toString('latin1'), b = /boundary=([^;]+)/.exec(req.headers['content-type'])[1];
  const part = text.split(`--${b}`).find((p) => p.includes(`name="${field}"`));
  return { name: /filename="([^"]+)"/.exec(part)[1], data: part.slice(part.indexOf('\r\n\r\n') + 4, -2) };
}

const FAMILIES = {
  klipper(m, req, url, raw) {
    if (req.headers['x-api-key'] !== m.code) return [401, {}];
    if (url.pathname === '/printer/objects/query') return [200, { result: { status: { webhooks: { state: 'ready' }, print_stats: { state: { idle: 'standby', stopped: 'cancelled' }[m.state] || m.state, filename: m.file || '', print_duration: 600 }, virtual_sdcard: { progress: m.progress }, extruder: { temperature: 209.8, target: 210 }, heater_bed: { temperature: 60, target: 60 } } } }];
    if (url.pathname === '/server/files/upload') { m.stored = upload(req, raw, 'file'); return [201, { item: { path: m.stored.name, root: 'gcodes' } }]; }
    if (url.pathname === '/printer/print/start') return m.start(url.searchParams.get('filename'));
    const a = /^\/printer\/print\/(pause|resume|cancel)$/.exec(url.pathname)?.[1];
    return a ? m.act(a) : [404, {}];
  },
  octoprint(m, req, url, raw) {
    if (req.headers['x-api-key'] !== m.code) return [403, {}];
    if (url.pathname === '/api/printer') return m.unplugged ? [409, {}] : [200, { state: { text: 'Operational', flags: { operational: true, ready: !['printing', 'paused'].includes(m.state), printing: m.state === 'printing', paused: m.state === 'paused' } }, temperature: { tool0: { actual: 209.8, target: 210 }, bed: { actual: 60, target: 60 } } }];
    if (url.pathname === '/api/job' && req.method === 'GET') return [200, { job: { file: { name: m.file || null } }, progress: { completion: m.file ? m.progress * 100 : null, printTimeLeft: m.file ? 1800 : null } }];
    if (url.pathname === '/api/files/local') { m.stored = upload(req, raw, 'file'); return [201, { files: { local: { name: m.stored.name, path: m.stored.name } } }]; }
    const body = JSON.parse(raw);
    if (url.pathname === '/api/job') return m.act(body.command === 'cancel' ? 'cancel' : body.action, 204);
    return body.command === 'select' && body.print ? m.start(decodeURIComponent(url.pathname.split('/').pop()), 204) : [400, {}];
  },
  prusalink(m, req, url, raw) {
    if (req.headers['x-api-key'] !== m.code) return [401, {}];
    const job = ['printing', 'paused'].includes(m.state);
    if (url.pathname === '/api/v1/status') return [200, { printer: { state: { stopped: 'STOPPED' }[m.state] || m.state.toUpperCase(), temp_nozzle: 209.8, target_nozzle: 210, temp_bed: 60, target_bed: 60 }, ...(job ? { job: { id: 7, progress: m.progress * 100, time_remaining: 1800 } } : {}) }];
    if (url.pathname === '/api/v1/job') return [200, { id: 7, file: { name: 'SHORT~1.GCO', display_name: m.file } }];
    const f = /^\/api\/v1\/files\/usb\/(.+)$/.exec(url.pathname)?.[1];
    if (f && req.method === 'PUT') { m.stored = { name: decodeURIComponent(f), data: raw.toString('latin1') }; return [201, {}]; }
    if (f && req.method === 'POST') return m.start(decodeURIComponent(f), 204);
    if (url.pathname === '/api/v1/job/7' && req.method === 'DELETE') return m.act('cancel', 204);
    const a = /^\/api\/v1\/job\/7\/(pause|resume)$/.exec(url.pathname)?.[1];
    return a && req.method === 'PUT' ? m.act(a, 204) : [404, {}];
  },
  flashforge(m, req, url, raw) {
    if (url.pathname === '/uploadGcode') {
      if (req.headers.checkcode !== m.code || req.headers.serialnumber !== m.serial || req.headers.printnow !== 'false') return [200, { code: 1, message: 'Access code is different' }];
      m.stored = upload(req, raw, 'gcodeFile'); return [200, { code: 0, message: 'Success' }];
    }
    const b = JSON.parse(raw);
    if (m.lanOnly === false) return [200, { code: -2, message: 'not lan mode' }];
    if (b.serialNumber !== m.serial) return [200, { code: 1, message: 'SN is different' }];
    if (b.checkCode !== m.code) return [200, { code: 1, message: 'Access code is different' }];
    if (url.pathname === '/detail') return [200, { code: 0, message: 'Success', detail: { status: { idle: 'ready', stopped: 'cancel', paused: 'pause' }[m.state] || m.state, printFileName: m.file || '', printProgress: m.progress, estimatedTime: 1800, platTemp: 60, platTargetTemp: 60, nozzleTemps: [209.8, 25, 25, 25], ...(m.slots ? { matlStationInfo: { slotInfos: m.slots } } : {}) } }];
    const ok = ([s, d]) => (s === 200 ? [200, { code: 0, message: 'Success' }] : [200, { code: 9, message: d.error || 'no' }]);
    if (url.pathname === '/printGcode') return ok(m.start(b.fileName));
    if (url.pathname === '/control' && b.payload.cmd === 'jobCtl_cmd') return ok(m.act({ pause: 'pause', continue: 'resume', cancel: 'cancel' }[b.payload.args.action]));
    return [404, {}];
  },
};

export async function mockPrinter(kind, extra = {}) {
  const m = { kind, code: 'right-code', serial: 'SN123', state: 'idle', file: null, progress: 0, stored: null, commands: [], ...extra };
  m.start = (name, ok = 200) => {
    m.commands.push('start');
    if (name !== m.stored?.name) return [404, { error: 'no such file' }];
    if (!m.deaf) Object.assign(m, { state: 'printing', file: name, progress: 0.25 });
    return [ok, {}];
  };
  m.act = (a, ok = 200) => { m.commands.push(a); if (!m.deaf) m.state = { pause: 'paused', resume: 'printing', cancel: 'stopped' }[a]; return [ok, {}]; };
  const server = http.createServer(async (req, res) => {
    const raw = await read(req);
    const [status, data] = m.redirect ? [302, {}] : FAMILIES[kind](m, req, new URL(req.url, 'http://x'), raw);
    res.writeHead(status, { 'content-type': 'application/json', ...(m.redirect ? { location: m.redirect } : {}) });
    res.end(status === 204 ? undefined : JSON.stringify(data));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  m.address = `http://127.0.0.1:${server.address().port}`;
  m.close = () => { server.closeAllConnections(); return new Promise((r) => server.close(r)); };
  return m;
}

/** A closed box as STL, in mm. */
export function boxStl(x, y, z) {
  const v = [[0, 0, 0], [x, 0, 0], [x, y, 0], [0, y, 0], [0, 0, z], [x, 0, z], [x, y, z], [0, y, z]];
  const f = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]];
  const b = Buffer.alloc(84 + 50 * f.length);
  b.writeUInt32LE(f.length, 80);
  f.forEach((t, i) => t.forEach((n, k) => v[n].forEach((c, j) => b.writeFloatLE(c, 84 + 50 * i + 12 * (k + 1) + 4 * j))));
  return b;
}
