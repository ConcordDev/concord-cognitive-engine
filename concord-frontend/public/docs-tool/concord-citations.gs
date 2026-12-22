/**
 * Concord in Google Docs: find a source, cite it, and keep every citation and
 * the reference list right.
 *
 * To add it: in your document choose Extensions, then Apps Script. Replace what
 * is there with this file, press Save, and reload the document. A Concord menu
 * appears. Google asks you to allow it the first time.
 *
 * A citation is ordinary text with a link that names its sources, so it still
 * updates after you move or copy it.
 *
 * @OnlyCurrentDoc
 */
var CONCORD = 'https://concord-os.org';
var CITE_LINK = CONCORD + '/lenses/research?cite=';
var LIST_NAME = 'concord-list';

function onOpen() {
  DocumentApp.getUi().createMenu('Concord').addItem('Cite from your library', 'concordOpen').addItem('Update everything', 'concordUpdate').addToUi();
}
function onInstall() { onOpen(); }
function concordOpen() { DocumentApp.getUi().showSidebar(HtmlService.createHtmlOutput(concordPage_()).setTitle('Cite with Concord')); }
function concordUpdate() { DocumentApp.getUi().alert(concordRefresh()); }

/** What the panel needs when it opens. */
function concordStart() {
  if (!key_()) return { connected: false };
  var styles = ask_('cite-styles').styles.filter(function (s) { return s.inText && s.inText !== 'note'; });
  var sources = ask_('reference-list').references.map(function (r) { return { id: r.id, title: r.title, by: [r.authors, r.year].filter(String).join(', ').slice(0, 120) }; });
  return { connected: true, styles: styles, style: style_(), sources: sources };
}
function concordConnect(key) {
  var mine = PropertiesService.getUserProperties(); mine.setProperty('concord.key', String(key).trim());
  try { return concordStart(); } catch (e) { mine.deleteProperty('concord.key'); throw e; }
}
function concordForget() { PropertiesService.getUserProperties().deleteProperty('concord.key'); }
function concordStyle(id) { PropertiesService.getDocumentProperties().setProperty('concord.style', id); return concordRefresh(); }

function concordCite(ids, page) {
  var cursor = DocumentApp.getActiveDocument().getCursor();
  if (!cursor) throw new Error('Click where the citation should go, then try again.');
  var text = cursor.insertText('…');
  if (!text) throw new Error('A citation can’t go there. Click inside a sentence.');
  text.setLinkUrl(CITE_LINK + ids.map(encodeURIComponent).join(',') + (page && ids.length === 1 ? '&p=' + encodeURIComponent(page) : ''));
  return concordRefresh();
}

function concordList() {
  var doc = DocumentApp.getActiveDocument();
  if (!doc.getNamedRanges(LIST_NAME).length) {
    var body = doc.getBody();
    body.appendParagraph(ask_('cite-document', { style: style_(), citations: [] }).heading).setHeading(DocumentApp.ParagraphHeading.HEADING1);
    mark_(doc, [body.appendParagraph('…').setHeading(DocumentApp.ParagraphHeading.NORMAL)]);
  }
  return concordRefresh();
}

/** Read every citation in the document, ask for the right words, and write them back. */
function concordRefresh() {
  var lock = LockService.getDocumentLock(); lock.waitLock(20000); // two updates at once would write over each other
  try {
    var doc = DocumentApp.getActiveDocument(); var found = marks_(doc.getBody());
    var out = ask_('cite-document', { style: style_(), citations: found.map(function (m) { return { ids: m.ids, page: m.page }; }) });
    for (var i = found.length - 1; i >= 0; i--) if (!out.citations[i].missing) write_(found[i], out.citations[i]); // last first, so earlier places stay put
    var lists = doc.getNamedRanges(LIST_NAME);
    lists.forEach(function (named, n) { if (n === 0) writeList_(doc, named, out.bibliography); else named.remove(); });
    var said = found.length === 1 ? '1 citation is up to date.' : found.length + ' citations are up to date.';
    if (out.missing.length) said += out.missing.length === 1 ? ' 1 source isn’t in your library any more, so its citation was left as it was.' : ' ' + out.missing.length + ' sources aren’t in your library any more, so their citations were left as they were.';
    return said;
  } finally { lock.releaseLock(); }
}

/** Every run of text that links to a Concord citation, in order. */
function marks_(body) {
  var out = []; var hit = null;
  while ((hit = body.findElement(DocumentApp.ElementType.TEXT, hit))) {
    var el = hit.getElement().asText(); var cuts = el.getTextAttributeIndices(); var end = el.getText().length;
    for (var i = 0; i < cuts.length; i++) {
      var url = el.getLinkUrl(cuts[i]); if (!url || url.indexOf(CITE_LINK) !== 0) continue;
      var stop = (i + 1 < cuts.length ? cuts[i + 1] : end) - 1; var last = out[out.length - 1];
      if (last && last.el === el && last.url === url && last.end === cuts[i] - 1) { last.end = stop; continue; } // one citation, two fonts
      var parts = url.slice(CITE_LINK.length).split('&p=');
      out.push({ el: el, start: cuts[i], end: stop, url: url, ids: parts[0].split(',').map(decodeURIComponent), page: parts[1] ? decodeURIComponent(parts[1]) : '' });
    }
  }
  return out;
}
function write_(m, c) {
  if (m.el.getText().slice(m.start, m.end + 1) !== c.text) { m.el.insertText(m.end + 1, c.text); m.el.deleteText(m.start, m.end); m.end = m.start + c.text.length - 1; }
  m.el.setLinkUrl(m.start, m.end, m.url); m.el.setUnderline(m.start, m.end, false); m.el.setForegroundColor(m.start, m.end, null);
  m.el.setTextAlignment(m.start, m.end, c.superscript ? DocumentApp.TextAlignment.SUPERSCRIPT : DocumentApp.TextAlignment.NORMAL);
}
function writeList_(doc, named, lines) {
  var old = named.getRange().getRangeElements().map(function (r) { var e = r.getElement(); while (e.getType() !== DocumentApp.ElementType.PARAGRAPH && e.getParent()) e = e.getParent(); return e; });
  var first = old[0]; var home = first.getParent(); var at = home.getChildIndex(first);
  var fresh = (lines.length ? lines : [{ runs: [{ text: 'Nothing is cited yet.' }] }]).map(function (line, i) {
    var p = home.insertParagraph(at + i, line.runs.map(function (r) { return r.text; }).join('')); p.setHeading(DocumentApp.ParagraphHeading.NORMAL);
    var t = p.editAsText(); var from = 0; t.setLinkUrl(null);
    line.runs.forEach(function (r) { var to = from + r.text.length - 1; t.setItalic(from, to, !!r.italic); t.setBold(from, to, !!r.bold); from = to + 1; });
    return p;
  });
  if (home.getChildIndex(old[old.length - 1]) === home.getNumChildren() - 1) home.appendParagraph(''); // Docs won't remove the last paragraph
  named.remove(); old.forEach(function (p) { p.removeFromParent(); }); mark_(doc, fresh);
}
function mark_(doc, paragraphs) { var range = doc.newRange(); paragraphs.forEach(function (p) { range.addElement(p); }); doc.addNamedRange(LIST_NAME, range.build()); }

function key_() { return PropertiesService.getUserProperties().getProperty('concord.key'); }
function style_() { return PropertiesService.getDocumentProperties().getProperty('concord.style') || 'apa'; }
function ask_(action, input) {
  var res = UrlFetchApp.fetch(CONCORD + '/api/lens/run', { method: 'post', contentType: 'application/json', muteHttpExceptions: true, headers: { Authorization: 'Bearer ' + key_() }, payload: JSON.stringify({ domain: 'research', action: action, input: input || {} }) });
  var body = null; try { body = JSON.parse(res.getContentText()); } catch (e) { /* not from Concord */ }
  var r = body && body.result && typeof body.result.ok === 'boolean' ? body.result : body;
  if (!body || body.ok === false || !r || r.ok === false) throw new Error((r && (r.message || r.error)) || (body && body.error) || 'Concord didn’t answer. Try again.');
  return r.result || r;
}

function concordPage_() {
  return '<!doctype html><style>*{box-sizing:border-box}body{font:14px/1.45 Roboto,Arial,sans-serif;color:#1d2430;margin:0;padding:12px;display:grid;gap:10px}[hidden]{display:none!important}section{display:grid;gap:8px}label{font-weight:600}input,select,button{font:inherit;width:100%;min-height:36px;padding:4px 10px;border:1px solid #c9ced8;border-radius:4px;background:#fff}button{font-weight:600;cursor:pointer}button.main{background:#2b5c4b;border-color:#2b5c4b;color:#fff}button:disabled{opacity:.5}ul{list-style:none;margin:0;padding:0;border:1px solid #c9ced8;border-radius:4px;max-height:45vh;overflow:auto}li label{display:flex;gap:8px;padding:8px 10px;font-weight:400}li input{width:18px;height:18px;min-height:0;flex:none}small{display:block;color:#5b6474}p{margin:0}</style>'
    + '<section id="off" hidden><p>Open Research on Concord, press Connect, and make a key for Google Docs. Paste it here once.</p><label for="key">Your key</label><input id="key" autocomplete="off"><button class="main" id="on">Connect</button><p><a href="' + CONCORD + '/lenses/research?connect=1" target="_blank">Get a key</a></p></section>'
    + '<section id="desk" hidden><label for="style">Style</label><select id="style"></select><label for="find">Find a source</label><input id="find" type="search" placeholder="Title, author or year"><ul id="list"></ul><label id="pl">Page<input id="page" maxlength="40"></label><button class="main" id="cite" disabled>Cite where the cursor is</button><button id="refs">Add the reference list</button><button id="up">Update everything</button><button id="bye">Disconnect</button></section><p id="said" role="status"></p>'
    + '<script>var $=function(i){return document.getElementById(i)},all=[],on={};function say(t){$("said").textContent=t||""}'
    + 'function run(f,args,then,wait){say(wait);lock(true);var g=google.script.run.withSuccessHandler(function(r){lock(false);say("");then(r)}).withFailureHandler(function(e){lock(false);say(e.message)});g[f].apply(g,args)}'
    + 'function lock(b){["on","refs","up","style"].forEach(function(i){$(i).disabled=b});$("cite").disabled=b||!ids().length}function ids(){return Object.keys(on)}'
    + 'function open_(d){$("off").hidden=d.connected;$("desk").hidden=!d.connected;if(!d.connected)return;all=d.sources;$("style").textContent="";d.styles.forEach(function(s){var o=document.createElement("option");o.value=s.id;o.textContent=s.name;$("style").appendChild(o)});$("style").value=d.style;draw()}'
    + 'function draw(){var w=$("find").value.toLowerCase().split(/\\s+/);$("list").textContent="";all.filter(function(s){var t=(s.title+" "+s.by).toLowerCase();return w.every(function(x){return t.indexOf(x)>=0})}).slice(0,60).forEach(function(s){var li=document.createElement("li"),l=document.createElement("label"),b=document.createElement("input"),t=document.createElement("span"),m=document.createElement("small");b.type="checkbox";b.checked=!!on[s.id];b.onchange=function(){if(b.checked)on[s.id]=1;else delete on[s.id];$("cite").disabled=!ids().length;$("pl").hidden=ids().length>1};t.textContent=s.title;m.textContent=s.by;t.appendChild(m);l.appendChild(b);l.appendChild(t);li.appendChild(l);$("list").appendChild(li)})}'
    + '$("on").onclick=function(){run("concordConnect",[$("key").value],function(d){$("key").value="";open_(d)},"Connecting")};$("find").oninput=draw;'
    + '$("cite").onclick=function(){run("concordCite",[ids(),$("page").value.trim()],function(r){on={};$("page").value="";$("pl").hidden=false;draw();$("cite").disabled=true;say(r)},"Citing")};$("refs").onclick=function(){run("concordList",[],say,"Writing the list")};$("up").onclick=function(){run("concordRefresh",[],say,"Updating")};'
    + '$("style").onchange=function(){run("concordStyle",[$("style").value],say,"Changing the style")};$("bye").onclick=function(){run("concordForget",[],function(){open_({connected:false})},"")};run("concordStart",[],open_,"Opening your library");</script>';
}
