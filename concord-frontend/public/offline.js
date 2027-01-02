/* global indexedDB */
(function () {
  'use strict';

  var list = document.getElementById('queued-actions');
  var empty = document.getElementById('queued-actions-empty');
  var retry = document.getElementById('retry');
  if (retry) retry.addEventListener('click', function () { window.location.reload(); });
  if (!list || !empty || !('indexedDB' in window)) return;

  function isMoneyAction(action) {
    var payload = action && action.payload && typeof action.payload === 'object'
      ? action.payload
      : {};
    var kind = String(payload.actionType || '');
    var endpoint = String(payload.endpoint || '');
    return /purchase|payment|trade|transfer|withdraw|buy|sell|wallet|money/i.test(
      kind + ' ' + endpoint
    );
  }

  function label(action) {
    var payload = action && action.payload && typeof action.payload === 'object'
      ? action.payload
      : {};
    var kind = String(payload.actionType || '');
    if (kind.indexOf('chat:') === 0) return 'Chat message';
    if (kind.indexOf('social:') === 0) return 'Social update';
    if (kind.indexOf('dtu:') === 0) return 'DTU change';
    if (kind.indexOf('profile:') === 0) return 'Profile change';
    if (kind.indexOf('feed:') === 0) return 'Feed preference';
    if (action.entity === 'chat') return 'Chat action';
    if (action.entity === 'dtu') return 'DTU action';
    return null;
  }

  function render(actions) {
    var safe = actions
      .filter(function (action) { return action && !action.quarantined && !isMoneyAction(action); })
      .map(function (action) { return { action: action, label: label(action) }; })
      .filter(function (entry) { return entry.label; })
      .sort(function (a, b) {
        return String(a.action.timestamp || '').localeCompare(String(b.action.timestamp || ''));
      })
      .slice(0, 20);

    list.replaceChildren();
    safe.forEach(function (entry) {
      var li = document.createElement('li');
      var title = document.createElement('span');
      var time = document.createElement('time');
      title.textContent = entry.label;
      if (entry.action.timestamp) {
        var parsed = new Date(entry.action.timestamp);
        if (!Number.isNaN(parsed.getTime())) {
          time.dateTime = entry.action.timestamp;
          time.textContent = parsed.toLocaleString();
        }
      }
      li.append(title);
      if (time.textContent) li.append(document.createTextNode(' · '), time);
      list.append(li);
    });
    empty.hidden = safe.length !== 0;
    list.hidden = safe.length === 0;
  }

  var opened = indexedDB.open('ConcordDB');
  opened.onerror = function () { empty.textContent = 'Queued actions are unavailable in this browser.'; };
  opened.onsuccess = function () {
    var db = opened.result;
    if (!db.objectStoreNames.contains('pendingActions')) {
      empty.textContent = 'No queued non-money actions on this device.';
      return;
    }
    var transaction = db.transaction('pendingActions', 'readonly');
    var request = transaction.objectStore('pendingActions').getAll();
    request.onerror = function () { empty.textContent = 'Could not read queued actions on this device.'; };
    request.onsuccess = function () { render(request.result || []); };
  };
})();
