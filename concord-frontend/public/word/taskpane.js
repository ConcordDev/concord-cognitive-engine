/* Concord in Word: find a source, cite it, and keep every citation and the
   reference list right. The server writes the words; this puts them in place.

   A citation is a content control tagged concord-cite-N. Which sources it names
   is kept in the document's own settings, so the file still updates after it is
   closed, moved or sent back to you. */
(function () {
  'use strict';
  var CITE = 'concord-cite-', LIST = 'concord-list', KEY = 'concord:word:key';
  var $ = function (id) { return document.getElementById(id); };
  var key = '', sources = [], chosen = new Set(), busy = false;

  function say(text) { $('said').textContent = text || ''; }
  function setting(name, value) {
    var s = Office.context.document.settings;
    if (value === undefined) return s.get('concord.' + name);
    s.set('concord.' + name, value);
    return new Promise(function (done, fail) {
      s.saveAsync(function (r) { if (r.status === Office.AsyncResultStatus.Failed) fail(new Error('Word couldn’t save the citation details in this file.')); else done(); });
    });
  }

  async function ask(action, input) {
    var res;
    try {
      res = await fetch('/api/lens/run', { method: 'POST', credentials: 'omit', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key }, body: JSON.stringify({ domain: 'research', action: action, input: input || {} }) });
    } catch { throw new Error('Concord can’t be reached. Check your connection.'); }
    var body = await res.json().catch(function () { return null; });
    if (res.status === 401) { var gone = new Error((body && body.error) || 'This key doesn’t work any more.'); gone.signedOut = true; throw gone; }
    var r = body && body.result && typeof body.result.ok === 'boolean' ? body.result : body; // the lens call wraps what the action said
    if (!res.ok || !body || body.ok === false || !r || r.ok === false) throw new Error((r && (r.message || r.error)) || (body && body.error) || 'Concord didn’t answer. Try again.');
    return r.result || r;
  }

  /** Read every citation in the file, ask for the right words, and write back what changed. */
  async function refresh() {
    return Word.run(async function (context) {
      var controls = context.document.body.contentControls;
      controls.load('items/tag,items/text'); await context.sync();
      var known = setting('cites') || {};
      var marks = [], lists = [], strangers = 0;
      controls.items.forEach(function (c) {
        if (c.tag === LIST) lists.push(c);
        else if (c.tag && c.tag.indexOf(CITE) === 0) { var m = known[c.tag.slice(CITE.length)]; if (m) marks.push({ control: c, ids: m.ids, page: m.page }); else strangers += 1; }
      });
      var out = await ask('cite-document', { style: $('style').value, citations: marks.map(function (m) { return { ids: m.ids, page: m.page }; }) });
      out.citations.forEach(function (c, i) {
        if (c.missing) return; // keep the words that are there rather than wipe them
        var control = marks[i].control;
        if (control.text !== c.text) control.insertText(c.text, 'Replace');
        control.font.superscript = !!c.superscript;
      });
      lists.forEach(function (control) {
        control.clear();
        if (!out.bibliography.length) { control.insertText('Nothing is cited yet.', 'Replace'); return; }
        out.bibliography.forEach(function (line, i) {
          var para = i ? control.insertParagraph('', 'End') : control.paragraphs.getFirst();
          line.runs.forEach(function (run) { var t = para.insertText(run.text, 'End'); t.font.italic = !!run.italic; t.font.bold = !!run.bold; t.font.superscript = false; });
        });
      });
      await context.sync();
      return { cited: marks.length, missing: out.missing.length, strangers: strangers, heading: out.heading };
    });
  }

  function report(r) {
    var bits = [r.cited === 1 ? '1 citation is up to date.' : r.cited + ' citations are up to date.'];
    if (r.missing) bits.push(r.missing === 1 ? '1 source isn’t in your library any more, so its citation was left as it was.' : r.missing + ' sources aren’t in your library any more, so their citations were left as they were.');
    if (r.strangers) bits.push(r.strangers === 1 ? '1 citation was pasted from another file and can’t be updated.' : r.strangers + ' citations were pasted from another file and can’t be updated.');
    say(bits.join(' '));
  }

  async function cite() {
    var ids = Array.from(chosen);
    var known = Object.assign({}, setting('cites')); var n = String((setting('next') || 0) + 1);
    known[n] = { ids: ids, page: ids.length === 1 ? $('page').value.trim() : '' };
    await setting('next', Number(n)); await setting('cites', known);
    await Word.run(async function (context) {
      var control = context.document.getSelection().getRange('End').insertContentControl(); // at the end, so selected words are never replaced
      control.tag = CITE + n; control.title = 'Concord citation'; control.appearance = 'BoundingBox';
      control.insertText('…', 'Replace'); control.getRange('After').select();
      await context.sync();
    });
    chosen.clear(); $('page').value = ''; draw();
    return refresh();
  }

  async function addList() {
    var has = await Word.run(async function (context) {
      var controls = context.document.body.contentControls; controls.load('items/tag'); await context.sync();
      return controls.items.some(function (c) { return c.tag === LIST; });
    });
    if (has) return refresh();
    var draft = await ask('cite-document', { style: $('style').value, citations: [] });
    await Word.run(async function (context) {
      var head = context.document.body.insertParagraph(draft.heading, 'End'); head.styleBuiltIn = Word.Style.heading1;
      var body = context.document.body.insertParagraph('', 'End'); body.styleBuiltIn = Word.Style.normal;
      var control = body.insertContentControl(); control.tag = LIST; control.title = 'Concord reference list'; control.appearance = 'BoundingBox';
      await context.sync();
    });
    return refresh();
  }

  function draw() {
    var words = $('find').value.toLowerCase().split(/\s+/).filter(Boolean);
    var shown = sources.filter(function (s) { var all = [s.title, s.authors, s.year, s.journal].join(' ').toLowerCase(); return words.every(function (w) { return all.indexOf(w) >= 0; }); }).slice(0, 60);
    var list = $('list'); list.textContent = '';
    shown.forEach(function (s) {
      var li = document.createElement('li'), label = document.createElement('label'), box = document.createElement('input'), text = document.createElement('span'), small = document.createElement('small');
      box.type = 'checkbox'; box.checked = chosen.has(s.id);
      box.addEventListener('change', function () { if (box.checked) chosen.add(s.id); else chosen.delete(s.id); buttons(); });
      text.textContent = s.title; small.textContent = [s.authors, s.year].filter(Boolean).join(', ').slice(0, 120); text.appendChild(small);
      label.append(box, text); li.appendChild(label); list.appendChild(li);
    });
    if (!shown.length) { var none = document.createElement('li'); none.className = 'none'; none.textContent = sources.length ? 'Nothing in your library matches.' : 'Your library is empty. Add papers in Research first.'; list.appendChild(none); }
    buttons();
  }
  function buttons() {
    $('cite').disabled = busy || !chosen.size; $('cite').textContent = chosen.size > 1 ? 'Cite ' + chosen.size + ' together' : 'Cite';
    $('page-label').hidden = chosen.size > 1; ['refs', 'update', 'style'].forEach(function (id) { $(id).disabled = busy; });
  }

  function show(connected) { $('key-form').hidden = connected; $('desk').hidden = !connected; }
  function forget() { key = ''; try { localStorage.removeItem(KEY); } catch { /* storage is off */ } show(false); }

  /** One thing at a time: two updates at once would write over each other. */
  async function run(work, waiting) {
    if (busy) return; busy = true; buttons(); say(waiting);
    try { var r = await work(); if (r) report(r); else say(''); } catch (e) { if (e.signedOut) forget(); say(e.message || 'That didn’t work. Try again.'); }
    busy = false; buttons();
  }

  async function open() {
    var got = await Promise.all([ask('cite-styles'), ask('reference-list')]);
    var select = $('style'); select.textContent = '';
    got[0].styles.filter(function (s) { return s.inText && s.inText !== 'note'; }).forEach(function (s) { var o = document.createElement('option'); o.value = s.id; o.textContent = s.name; select.appendChild(o); });
    select.value = setting('style') || 'apa'; if (!select.value) select.value = 'apa';
    sources = got[1].references || []; show(true); draw();
  }

  Office.onReady(function (info) {
    if (info.host !== Office.HostType.Word) { say('Open this from Word: References, then Cite with Concord.'); return; }
    $('key-form').addEventListener('submit', function (e) {
      e.preventDefault(); key = $('key').value.trim(); if (!key) { say('Paste your key first.'); return; }
      void run(async function () { await open(); try { localStorage.setItem(KEY, key); } catch { /* asked again next time */ } $('key').value = ''; }, 'Connecting');
    });
    $('find').addEventListener('input', draw);
    $('cite').addEventListener('click', function () { void run(cite, 'Citing'); });
    $('refs').addEventListener('click', function () { void run(addList, 'Writing the list'); });
    $('update').addEventListener('click', function () { void run(async function () { sources = (await ask('reference-list')).references || []; draw(); return refresh(); }, 'Updating'); });
    $('style').addEventListener('change', function () { void run(async function () { await setting('style', $('style').value); return refresh(); }, 'Changing the style'); });
    $('forget').addEventListener('click', function () { forget(); say('Disconnected. Your citations stay in the file.'); });
    try { key = localStorage.getItem(KEY) || ''; } catch { key = ''; }
    if (key) void run(open, 'Opening your library'); else show(false);
  });
}());
