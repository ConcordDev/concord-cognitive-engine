// MU-03 WebGL JS socket adapter. Protocol is text JSON frames
// ({evt, data}) both ways; ConcordClient.cs DllImports these four
// functions and receives OnWsOpen/OnWsClose/OnWsError/OnWsMessage via
// SendMessage('ConcordClient', ...). Runtime proof (served build
// connects, kingdom:data in Chrome) is proof-blocked-runner; the
// contract + event routing are pinned headless by mu-03 pin, which
// executes this file against a fake WebSocket.
mergeInto(LibraryManager.library, {
  ConcordWsConnect: function (urlPtr) {
    var url = UTF8ToString(urlPtr);
    try {
      if (window._concordWs) {
        try { window._concordWs.close(); } catch (e) {}
      }
      var ws = new WebSocket(url);
      window._concordWs = ws;
      // Stale-socket guard: events from a replaced socket must not
      // reach ConcordClient (an old socket's onclose would otherwise
      // mark the NEW connection disconnected).
      var current = function () { return window._concordWs === ws; };
      ws.onopen = function () {
        if (current()) SendMessage('ConcordClient', 'OnWsOpen', '');
      };
      ws.onclose = function () {
        if (current()) SendMessage('ConcordClient', 'OnWsClose', '');
      };
      ws.onerror = function () {
        if (current()) SendMessage('ConcordClient', 'OnWsError', 'error');
      };
      ws.onmessage = function (ev) {
        if (!current()) return;
        if (typeof ev.data === 'string') {
          SendMessage('ConcordClient', 'OnWsMessage', ev.data);
        } else {
          // Protocol is text JSON; a binary frame is a bug upstream.
          // Named and dropped, never silently swallowed.
          console.warn('[ConcordWs] binary_frame_unsupported: dropping non-text frame');
        }
      };
    } catch (e) {
      SendMessage('ConcordClient', 'OnWsError', String(e));
    }
  },

  ConcordWsSend: function (msgPtr) {
    var msg = UTF8ToString(msgPtr);
    var ws = window._concordWs;
    if (ws && ws.readyState === 1) {
      ws.send(msg);
    } else {
      // C# queues pre-auth frames itself; a send reaching here while
      // not OPEN is a dropped frame and must not be silent.
      console.warn('[ConcordWs] send_dropped_not_open: readyState=' +
        (ws ? ws.readyState : 'none'));
    }
  },

  ConcordWsClose: function () {
    var ws = window._concordWs;
    // Clear first so the socket's own onclose is stale-guarded and
    // does not double-report a deliberate close as a disconnect.
    window._concordWs = null;
    if (ws) {
      try { ws.close(); } catch (e) {}
    }
  },

  ConcordReadConfig: function (keyPtr) {
    var key = UTF8ToString(keyPtr);
    var cfg = window.CONCORD_UNITY_CONFIG || {};
    var v = cfg[key] || '';
    var len = lengthBytesUTF8(v) + 1;
    var buf = _malloc(len);
    stringToUTF8(v, buf, len);
    return buf;
  }
});
