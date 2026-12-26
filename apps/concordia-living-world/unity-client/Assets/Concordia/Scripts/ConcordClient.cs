using System;
using System.Collections.Generic;
using System.Net.WebSockets;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using UnityEngine;
using Concordia.Aura;
using Concordia.Settlement;

namespace Concordia
{
    /// <summary>
    /// Presentation socket. Same envelope as Godot: { evt, data }.
    /// Editor/desktop: System.Net.WebSockets. WebGL: browser WebSocket via
    /// Assets/Plugins/WebGL/ConcordWs.jslib (ClientWebSocket does not exist
    /// on IL2CPP WebGL).
    /// </summary>
    public class ConcordClient : MonoBehaviour
    {
        [SerializeField] string gatewayUrl = "wss://live.concordos.ai/unity-ws";
        [SerializeField] string kitchenUrl = "ws://127.0.0.1:5050/unity-ws";
        [SerializeField] string worldId = "concordia-hub";
        [SerializeField] string bearerToken = "";
        public event Action<string, string> OnEvent;
        ClientWebSocket _ws;
        CancellationTokenSource _cts;
        bool _jsOpen;
        readonly Dictionary<string, TaskCompletionSource<string>> _dialogueWait =
            new Dictionary<string, TaskCompletionSource<string>>();
        readonly Dictionary<string, TaskCompletionSource<string>> _lensWait =
            new Dictionary<string, TaskCompletionSource<string>>();
        // Pass 2: concordia:system / concordia:systems correlation,
        // same waiter pattern as lens/dialogue over this one socket.
        readonly Dictionary<string, TaskCompletionSource<string>> _systemWait =
            new Dictionary<string, TaskCompletionSource<string>>();
        public static string LastSystemReason { get; private set; } = "";
        public bool Connected =>
#if UNITY_WEBGL && !UNITY_EDITOR
            _jsOpen;
#else
            _ws != null && _ws.State == WebSocketState.Open;
#endif
        /// <summary>Socket open AND the server has accepted our auth (sent `hello`).</summary>
        public bool Ready => Connected && _authed;
        // The gateway requires `auth` to be the first frame; anything sent
        // between socket-open and `hello` (a voice join, a host register, the
        // lean-play scene requests) got the socket closed with 4401
        // auth_required — found by proxying the headless host 2026-09-27,
        // where it reconnected every 8 s forever. Sends wait here until hello.
        volatile bool _authed;
        readonly List<string> _preAuth = new List<string>();
        const int MaxPreAuth = 128;
        public static string StatusJson { get; private set; } = "{\"ok\":false,\"reason\":\"no_gateway\"}";
        public static string LastReason { get; private set; } = "no_gateway";
        public static string HudLine { get; private set; } = "";
        public static string AuraCompositionLine { get; private set; } = "";
        public static string FieldBecause { get; private set; } = "";
        public static int AbandonedCount { get; private set; }
        public static string SnapshotJson { get; private set; } = "";
        public static string PartyLine { get; private set; } = "PARTY  ·  you";
        public static int PartyCount { get; private set; } = 1;
        public static string DungeonLine { get; private set; } = "";
        public static bool HoldLocked { get; private set; }
        public static string HoldLockReason { get; private set; } = "";
        public static string RunLine { get; private set; } = "";
        public static ConcordClient Live { get; private set; }
        public string DungeonInstanceId { get; private set; } = "";
        string _userId = "";
        // MU-06: resume token from the last hello (cf.mmo.resume). Kept
        // across MarkDisconnected so a reconnect can reattach the same
        // session; only sent while the flag is on.
        string _resumeToken = "";
        public bool LastHelloResumed { get; private set; }
        // MU-04: set when the server refuses our position stream as
        // superseded (a newer connection owns it); SendMove then stops
        // sending instead of fighting the newer stream. Cleared on hello.
        bool _streamSuperseded;
        float _retryAt;
        readonly System.Collections.Concurrent.ConcurrentQueue<System.Action> _main =
            new System.Collections.Concurrent.ConcurrentQueue<System.Action>();

        public string WorldId => worldId;
        /// <summary>The authenticated account id ("" until the gateway says hello).</summary>
        public string UserId => _userId;

        void Awake()
        {
            // Dedicated GO is named ConcordClient so the WebGL jslib
            // SendMessage target stays stable. Never rename Player.
            if (gameObject.name != "ConcordClient")
                gameObject.name = "ConcordClient";
            Live = this;
            ApplyPageConfig();
        }

        void OnEnable()
        {
            Live = this;
            StampPresenterWorld();
        }

        void Update()
        {
            System.Action a;
            while (_main.TryDequeue(out a))
            {
                try { a(); }
                catch (Exception e) { Debug.LogWarning("Concord frame: " + e.Message); }
            }
            AdaptiveScore.Tick();
            if (Connected) return;
#if UNITY_WEBGL && !UNITY_EDITOR
            if (string.IsNullOrWhiteSpace(gatewayUrl)) return;
#endif
            if (Time.unscaledTime < _retryAt) return;
            _retryAt = Time.unscaledTime + 8f;
            _ = EnsureConnected();
        }

        void RunMain(System.Action a)
        {
            if (a != null) _main.Enqueue(a);
        }

        void OnDestroy()
        {
            if (Live == this) Live = null;
            _cts?.Cancel();
#if UNITY_WEBGL && !UNITY_EDITOR
            ConcordWsClose();
#else
            _ws?.Dispose();
#endif
        }

        void ApplyPageConfig()
        {
#if UNITY_WEBGL && !UNITY_EDITOR
            // Do not fall through to the Editor's live.concordos.ai default.
            gatewayUrl = "";
            var cfgGw = ConcordReadConfig("gatewayUrl");
            var cfgWorld = ConcordReadConfig("worldId");
            var cfgTok = ConcordReadConfig("token");
            if (!string.IsNullOrEmpty(cfgGw)) gatewayUrl = cfgGw;
            if (!string.IsNullOrEmpty(cfgWorld)) worldId = cfgWorld;
            if (!string.IsNullOrEmpty(cfgTok)) bearerToken = cfgTok;

            var href = Application.absoluteURL ?? "";
            var q = href.Contains("?") ? href.Substring(href.IndexOf('?') + 1) : "";
            var hash = q.IndexOf('#');
            if (hash >= 0) q = q.Substring(0, hash);
            foreach (var part in q.Split('&'))
            {
                var kv = part.Split(new[] { '=' }, 2);
                if (kv.Length != 2) continue;
                var key = Uri.UnescapeDataString(kv[0]);
                var val = Uri.UnescapeDataString(kv[1]);
                if (key == "CONCORD_GATEWAY_URL" && !string.IsNullOrEmpty(val)) gatewayUrl = val;
                if (key == "CONCORD_WORLD_ID" && !string.IsNullOrEmpty(val)) worldId = val;
                if (key == "CONCORD_AUTH_TOKEN" && !string.IsNullOrEmpty(val)) bearerToken = val;
            }
            kitchenUrl = "";
#else
            // Standalone (e.g. the headless world host on a server): take the
            // gateway, token and world from the environment or command line, the
            // same way the browser build takes them from its page.
            string Arg(string name)
            {
                try
                {
                    foreach (var a in System.Environment.GetCommandLineArgs())
                        if (a.StartsWith("-" + name + "=")) return a.Substring(name.Length + 2);
                }
                catch { }
                return null;
            }
            var envGw = Arg("concordGateway") ?? System.Environment.GetEnvironmentVariable("CONCORD_GATEWAY_URL");
            var envTok = Arg("concordToken") ?? System.Environment.GetEnvironmentVariable("CONCORD_AUTH_TOKEN");
            var envWorld = Arg("concordWorld") ?? System.Environment.GetEnvironmentVariable("CONCORD_WORLD_ID");
            if (!string.IsNullOrEmpty(envGw)) { gatewayUrl = envGw; kitchenUrl = ""; }
            if (!string.IsNullOrEmpty(envTok)) bearerToken = envTok;
            if (!string.IsNullOrEmpty(envWorld)) worldId = envWorld;
#endif
        }

        async void Start()
        {
            if (ConcordiaHost.LeanPlay)
            {
                // Connect after Hub staged via ConcordiaGame.DressHeroAfterHub → EnsureConnected.
                Debug.Log("[Concordia] LeanPlay: defer ConcordClient websocket until Hub staged");
                return;
            }

            _cts = new CancellationTokenSource();
            LastReason = "connecting";
            StatusJson = "{\"ok\":false,\"reason\":\"connecting\"}";
            _retryAt = 8f;
#if UNITY_WEBGL && !UNITY_EDITOR
            if (string.IsNullOrWhiteSpace(gatewayUrl))
            {
                MarkDisconnected();
                return;
            }
            ConcordWsConnect(gatewayUrl);
#else
#if UNITY_EDITOR
            // Kitchen 2B first. live.concordos.ai is the shipped client fallback.
            var urls = new[] { kitchenUrl, gatewayUrl };
#else
            var urls = new[] { gatewayUrl, kitchenUrl };
#endif
            Exception last = null;
            foreach (var url in urls)
            {
                if (string.IsNullOrWhiteSpace(url)) continue;
                try
                {
                    _ws?.Dispose();
                    _authed = false;
                    lock (_preAuth) _preAuth.Clear();
                    _ws = new ClientWebSocket();
                    await _ws.ConnectAsync(new Uri(url), _cts.Token);
                    last = null;
                    break;
                }
                catch (Exception e)
                {
                    last = e;
                    _ws?.Dispose();
                    _ws = null;
                }
            }
            if (_ws == null || _ws.State != WebSocketState.Open)
            {
                LastReason = "no_gateway";
                StatusJson = "{\"ok\":false,\"reason\":\"no_gateway\"}";
                Debug.LogWarning("Concord gateway not reachable yet: " + (last != null ? last.Message : "no url"));
                return;
            }
            await AfterOpen();
#endif
        }

        /// <summary>Retry kitchen then live if Talk happens before Start finished, or after a drop.</summary>
        public async Task<bool> EnsureConnected()
        {
            if (Connected) return true;
            if (_cts == null || _cts.IsCancellationRequested)
                _cts = new CancellationTokenSource();
#if UNITY_WEBGL && !UNITY_EDITOR
            return Connected;
#else
            var urls =
#if UNITY_EDITOR
                new[] { kitchenUrl, gatewayUrl };
#else
                new[] { gatewayUrl, kitchenUrl };
#endif
            foreach (var url in urls)
            {
                if (string.IsNullOrWhiteSpace(url)) continue;
                try
                {
                    _ws?.Dispose();
                    _authed = false;
                    lock (_preAuth) _preAuth.Clear();
                    _ws = new ClientWebSocket();
                    await _ws.ConnectAsync(new Uri(url), _cts.Token);
                    await AfterOpen();
                    return Connected;
                }
                catch
                {
                    _ws?.Dispose();
                    _ws = null;
                }
            }
            return false;
#endif
        }

        public void OnWsOpen(string unused)
        {
            _authed = false;
            lock (_preAuth) _preAuth.Clear();
            _jsOpen = true;
            _ = AfterOpen();
        }

        public void OnWsClose(string _)
        {
            _jsOpen = false;
            MarkDisconnected();
        }

        public void OnWsError(string _)
        {
            _jsOpen = false;
            MarkDisconnected();
        }

        public void OnWsMessage(string text)
        {
            TryParseEvt(text, out var evt);
            HandleFrame(evt, text);
            OnEvent?.Invoke(evt, text);
        }

        async Task AfterOpen()
        {
            try
            {
                StampPresenterWorld();
                var token = string.IsNullOrEmpty(bearerToken) ? "unity-local-guest" : bearerToken;
                // MU-06: present the resume token only behind cf.mmo.resume
                // (server-advertised last session; default off = legacy auth).
                var resume = ConcordiaFlags.On(ConcordiaFlags.MmoResume) && !string.IsNullOrEmpty(_resumeToken)
                    ? ",\"resumeToken\":\"" + Escape(_resumeToken) + "\"" : "";
                await SendEvt("auth", "{\"token\":\"" + Escape(token) + "\"" + resume + "}");
                if (ConcordiaHost.LeanPlay)
                {
                    await SendEvt("scene:request", "{\"worldId\":\"" + Escape(worldId) + "\"}");
                    await SendEvt("kingdom:request", "{\"worldId\":\"" + Escape(worldId) + "\"}");
                    await SendEvt("room:join", "{\"room\":\"world:" + Escape(worldId) + "\"}");
                    await SendEvt("party:request", "{\"worldId\":\"" + Escape(worldId) + "\"}");
                    await SendEvt("world:snapshot", "{\"worldId\":\"" + Escape(worldId) + "\"}");
                    await RequestLivingHub();
                    LastReason = "lean_connected";
                    StatusJson = "{\"ok\":true,\"reason\":\"lean_connected\"}";
                    Debug.Log("[Concordia] LeanPlay: WS full handshake (ApplyScene staged; AgentBody later)");
#if !(UNITY_WEBGL && !UNITY_EDITOR)
                    _ = ReceiveLoop();
#endif
                    return;
                }
                await SendEvt("scene:request", "{\"worldId\":\"" + Escape(worldId) + "\"}");
                await SendEvt("kingdom:request", "{\"worldId\":\"" + Escape(worldId) + "\"}");
                await SendEvt("room:join", "{\"room\":\"world:" + Escape(worldId) + "\"}");
                await SendEvt("party:request", "{\"worldId\":\"" + Escape(worldId) + "\"}");
                await SendEvt("world:snapshot", "{\"worldId\":\"" + Escape(worldId) + "\"}");
                await RequestLivingHub();
                await LensRun("skills", "mastery");
                LastReason = "awaiting_kingdom";
                StatusJson = "{\"ok\":false,\"reason\":\"awaiting_kingdom\"}";
                // AgentBody ModularPerson on connect doubles Hub boot cost — defer on lean Macs.
                if (ConcordiaHost.AutoSpawnAgentBody)
                    RestoreAgentSoul();
                else
                    Debug.Log("[Concordia] LeanPlay: skip AgentBody auto-spawn at connect (bind later)");
#if !(UNITY_WEBGL && !UNITY_EDITOR)
                _ = ReceiveLoop();
#endif
            }
            catch (Exception e)
            {
                MarkDisconnected();
                Debug.LogWarning("Concord gateway handshake failed: " + e.Message);
            }
        }

        void MarkDisconnected()
        {
            _authed = false;
            lock (_preAuth) _preAuth.Clear();
            LastReason = "no_gateway";
            StatusJson = "{\"ok\":false,\"reason\":\"no_gateway\"}";
            HudLine = "";
            FieldBecause = "";
            AbandonedCount = 0;
            SnapshotJson = "";
            PartyLine = "PARTY  ·  you";
            PartyCount = 1;
            DungeonLine = "";
            HoldLocked = false;
            HoldLockReason = "";
            RunLine = "";
            SkillLattice.Reset();
            ProximityVoice.Reset();
            // Pass 2: pending system calls fail honestly as no_gateway,
            // never hang and never fake success across a disconnect.
            if (_systemWait.Count > 0)
            {
                var pending = new List<KeyValuePair<string, TaskCompletionSource<string>>>(_systemWait);
                _systemWait.Clear();
                foreach (var kv in pending)
                    kv.Value.TrySetResult(ConcordiaSystemClient.LocalRefusalJson(
                        "no_gateway", "", "", kv.Key));
            }
            LastSystemReason = "no_gateway";
        }

        void HandleFrame(string evt, string text)
        {
            if (evt == "hello")
            {
                var uid = JsonString(text, "userId");
                if (!string.IsNullOrEmpty(uid)) _userId = uid;
                // P0-20: a Unity hello may advertise cf.* flags — the
                // server-advertised set overrides local flag values in the
                // ConcordiaFlags registry. Absent flags: nothing changes.
                var flagsJson = JsonObjectSpan(text, "flags");
                if (!string.IsNullOrEmpty(flagsJson)) ConcordiaFlags.ApplyServerFlagsJson(flagsJson);
                // Integration composition: run enabled method-invoke
                // descriptors once per hello, results stored; const/
                // library listed, flag-off never runs.
                AuraCompositionLine = Concordia.Aura.ConcordiaAuraComposition.OnHello();
                // MU-06: remember the session token + whether this hello
                // resumed. State re-fetch rides the P0-22/23 calls below.
                var sessionToken = JsonString(text, "sessionToken");
                if (!string.IsNullOrEmpty(sessionToken)) _resumeToken = sessionToken;
                LastHelloResumed = text.Contains("\"resumed\":true");
                _streamSuperseded = false; // MU-04: fresh hello, fresh stream claim
                if (!_authed) { _authed = true; _ = FlushPreAuth(); }
                ServerFirstRestore.MaybeRunOnHello(); // P0-22, flag-gated no-op otherwise
                _ = SendPlayerStateLoad(); // P0-23, flag-gated no-op otherwise
                // Pass 2: concordia:system slice consumers (catalog,
                // vendor/storefront/quest fetch, player resume line).
                // Master flag off = lines name flag_off, nothing sent.
                _ = Concordia.Aura.ConcordiaSystemConsumers.OnHello();
                return;
            }
            if (evt == "player:move:refused")
            {
                // MU-04: newer connection owns the position stream.
                _streamSuperseded = true;
                LastReason = "superseded_stream";
                return;
            }
            if (evt == "auth:error")
            {
                Debug.LogWarning("[ConcordClient] auth refused: " + text);
                return;
            }
            if (evt == "kingdom:data")
            {
                ApplyKingdom(text);
                return;
            }
            if (evt == "npc:residents")
            {
                RunMain(() => HubResidents.Apply(text));
                return;
            }
            if (evt == "npc:conversation-bid")
            {
                RunMain(() => HubResidents.PlayConversation(text));
                return;
            }
            if (evt == "world:aerial-traffic")
            {
                RunMain(() => AerialTraffic.Apply(text));
                return;
            }
            if (evt == "npc:attack:ack")
            {
                // P0-14: record the server's resolution verbatim.
                // Applying it to the player is the named remainder
                // (ConcordiaPlayer divergence); nothing mutates here.
                ServerStrikeAck.Apply(text);
                return;
            }
            if (evt == "player:state:ack")
            {
                // P0-23: stand at the saved anchor, or Canon.Spawn on
                // the server-named fallback. Flag-gated at send time.
                RunMain(() => PlayerStateSync.ApplyAck(text));
                return;
            }
            if (evt == "combat:attack:ack")
            {
                var because = JsonString(text, "because");
                if (!string.IsNullOrEmpty(because)) FieldBecause = because;
                return;
            }
            if (evt == "character:created" || evt == "character:bound" || evt == "character:loaded")
            {
                RunMain(() =>
                {
                    try { PresentAgentSoul(text, evt == "character:bound" || JsonFlagTrue(text, "spawn")); }
                    catch (System.Exception ex)
                    { Debug.LogWarning("[Concordia] LeanPlay: PresentAgentSoul failed: " + ex.Message); }
                });
                return;
            }
            if (evt == "agent:intent:ack")
            {
                RunMain(() => ApplyAgentIntent(text));
                return;
            }
            if (evt == "scene:data")
            {
                // LeanPlay: ApplyScene stages PlaceKernelBuilding one/frame (Court still owns local plaza).
                RunMain(() => ApplyScene(text));
                return;
            }
            if (evt == "world:snapshot")
            {
                RunMain(() => ApplyWorldSnapshot(text));
                return;
            }
            if (evt == "webrtc:peer-list")
            {
                var n = JsonArrayCount(text, "peers");
                RunMain(() => ProximityVoice.OnPeerList(n));
                return;
            }
            if (evt == "webrtc:peer-joined")
            {
                RunMain(ProximityVoice.OnPeerJoined);
                return;
            }
            if (evt == "webrtc:peer-left")
            {
                RunMain(ProximityVoice.OnPeerLeft);
                return;
            }
            if (evt == "webrtc:error")
            {
                var why = JsonString(text, "reason");
                RunMain(() => { if (!string.IsNullOrEmpty(why)) ProximityVoice.Status = why; });
                return;
            }
            if (evt == "world:clock")
            {
                var phase = JsonFloat(text, "phase", WorldClock.Hour / 24f);
                var segment = JsonString(text, "segment");
                RunMain(() => WorldClock.BindKernelClock(phase, segment));
                return;
            }
            if (evt == "world:weather" || evt == "weather:update")
            {
                var w = JsonString(text, "type");
                if (string.IsNullOrEmpty(w)) w = JsonString(text, "weather");
                RunMain(() =>
                {
                    WorldClock.BindKernelWeather(w);
                    if (!string.IsNullOrEmpty(w)) WorldClock.NoteAct("weather · " + w);
                });
                return;
            }
            if (evt == "combat:hit" || evt == "combat:impact")
            {
                RunMain(() => ApplyCombatFeel(text, evt == "combat:impact"));
                return;
            }
            if (evt == "combat:kill")
            {
                var who = JsonString(text, "targetId");
                if (string.IsNullOrEmpty(who)) who = JsonString(text, "targetName");
                RunMain(() =>
                {
                    WorldClock.NoteAct(string.IsNullOrEmpty(who) ? "a death" : who + " fell");
                    ConcordiaHUD.Announce("Fell", string.IsNullOrEmpty(who) ? "someone died" : who);
                    var at = ConcordiaPlayer.Live ? ConcordiaPlayer.Live.transform.position : Vector3.zero;
                    NpcLife.NoteKernelDeath(who, at);
                });
                return;
            }
            if (evt == "combat:telegraph")
            {
                var kind = JsonString(text, "perilKind");
                if (string.IsNullOrEmpty(kind)) kind = JsonString(text, "kind");
                var counter = JsonString(text, "counter");
                var ms = JsonFloat(text, "anticipationMs", 400f);
                RunMain(() => Hostile.BindKernel(kind, counter, ms / 1000f));
                return;
            }
            if (evt == "world:crisis" || evt == "world:plague-declared")
            {
                var kind = JsonString(text, "type");
                if (string.IsNullOrEmpty(kind)) kind = evt == "world:plague-declared" ? "plague" : "crisis";
                RunMain(() =>
                {
                    WorldClock.NoteAct("crisis · " + kind);
                    ConcordiaHUD.Announce("Crisis", kind);
                    AdaptiveScore.Apply("world:crisis");
                });
                return;
            }
            if (evt == "world:crisis-resolved")
            {
                RunMain(() =>
                {
                    WorldClock.NoteAct("the crisis broke");
                    ConcordiaHUD.Announce("Resolved", "the crisis broke");
                    AdaptiveScore.Apply("world:crisis-resolved");
                });
                return;
            }
            if (evt == "quest:completed" || evt == "npc:quest-completed")
            {
                var q = JsonString(text, "questId");
                RunMain(() => WorldClock.NoteAct(string.IsNullOrEmpty(q) ? "a quest closed" : "quest closed · " + q));
                return;
            }
            if (evt == "npc:quest-accepted")
            {
                RunMain(() => WorldClock.NoteAct("someone took a quest"));
                return;
            }
            if (evt == "npc:level-up")
            {
                RunMain(() => WorldClock.NoteAct("someone grew"));
                return;
            }
            if (evt == "world:npc-gather")
            {
                var res = JsonString(text, "resourceName");
                if (string.IsNullOrEmpty(res)) res = JsonString(text, "resourceId");
                var amt = JsonInt(text, "amount", 0);
                var line = string.IsNullOrEmpty(res) ? "someone harvested" : "harvest · " + res;
                if (amt > 0) line += " ×" + amt;
                RunMain(() => WorldClock.PushFeed("economy", line));
                return;
            }
            if (evt == "concordia:system:result" || evt == "concordia:systems:result")
            {
                var sysReq = JsonString(text, "requestId");
                if (!string.IsNullOrEmpty(sysReq) && _systemWait.TryGetValue(sysReq, out var sysTcs))
                {
                    sysTcs.TrySetResult(text);
                    return;
                }
                LastSystemReason = "orphan_result";
                return;
            }
            if (evt == "lens:result")
            {
                // A LensRunAwait caller gets its own reply by requestId.
                var lensReq = JsonString(text, "requestId");
                if (!string.IsNullOrEmpty(lensReq) && _lensWait.TryGetValue(lensReq, out var lensTcs))
                {
                    lensTcs.TrySetResult(text);
                    return;
                }
                RunMain(() => ApplyLensResult(text));
                return;
            }
            if (evt == "dialogue:data")
            {
                ApplyDialogue(text);
                return;
            }
            if (evt == "npc:heir-rose")
            {
                var heir = JsonString(text, "heirName");
                if (string.IsNullOrEmpty(heir)) heir = JsonString(text, "heir_name");
                var from = JsonString(text, "deceasedName");
                if (string.IsNullOrEmpty(from)) from = JsonString(text, "deceased_name");
                var last = JsonString(text, "lastWords");
                var line = string.IsNullOrEmpty(heir) ? "an heir rose" : heir + " inherited";
                if (!string.IsNullOrEmpty(from)) line += " from " + from;
                if (!string.IsNullOrEmpty(last)) line += " — \"" + last + "\"";
                RunMain(() =>
                {
                    WorldClock.PushFeed("lineage", line);
                    ConcordiaHUD.Announce("Heir rose", line);
                });
                return;
            }
            if (evt == "secret:weaponised")
            {
                var kind = JsonString(text, "kind");
                if (string.IsNullOrEmpty(kind)) kind = "leverage";
                var schemeId = JsonString(text, "schemeId");
                var line = "a secret turned — " + kind;
                RunMain(() =>
                {
                    WorldClock.NoteAct(line);
                    ConcordiaHUD.Announce("Betrayal", line);
                    if (!string.IsNullOrEmpty(schemeId)) Plots.Seed(line, schemeId);
                });
                return;
            }
            if (evt == "scheme:overheard")
            {
                var snippet = JsonString(text, "snippet");
                var schemeId = JsonString(text, "schemeId");
                var kind = JsonString(text, "schemeKind");
                var line = snippet;
                if (string.IsNullOrEmpty(line)) line = string.IsNullOrEmpty(kind) ? "a plot in the air" : kind;
                RunMain(() =>
                {
                    Plots.Seed(line, schemeId);
                    WorldClock.NoteAct("overheard — " + line);
                    ConcordiaHUD.Announce("Overheard", line);
                });
                return;
            }
            if (evt == "npc:scheme-resolved")
            {
                var plotter = JsonString(text, "plotterName");
                if (string.IsNullOrEmpty(plotter)) plotter = JsonString(text, "plotter");
                var target = JsonString(text, "targetName");
                if (string.IsNullOrEmpty(target)) target = JsonString(text, "target");
                var kind = JsonString(text, "kind");
                if (string.IsNullOrEmpty(kind)) kind = "scheme";
                var outcome = JsonString(text, "outcome");
                var line = kind;
                if (!string.IsNullOrEmpty(plotter) && !string.IsNullOrEmpty(target))
                    line = plotter + " ↔ " + target + ": " + kind;
                else if (!string.IsNullOrEmpty(plotter))
                    line = plotter + " · " + kind;
                if (!string.IsNullOrEmpty(outcome)) line += " · " + outcome;
                RunMain(() =>
                {
                    WorldClock.NoteAct("scheme closed — " + line);
                    ConcordiaHUD.Announce("Scheme", line);
                    AdaptiveScore.Apply("npc:scheme-resolved", outcome);
                });
                return;
            }
            if (evt == "gift:result")
            {
                var npcId = JsonString(text, "npcId");
                var aff = JsonFloat(text, "affinity", -1f);
                if (aff >= 0f && !string.IsNullOrEmpty(npcId)) Bonds.Set(npcId, aff);
                var reaction = JsonString(text, "reaction");
                if (!string.IsNullOrEmpty(reaction))
                    WorldClock.NoteAct("gift · " + reaction);
                return;
            }
            if (evt == "scheme:intervened")
            {
                RunMain(() =>
                {
                    if (JsonFlagFalse(text, "ok"))
                    {
                        var reason = JsonString(text, "reason");
                        if (string.IsNullOrEmpty(reason)) reason = "the plot did not take";
                        WorldClock.NoteAct(reason);
                        ConcordiaHUD.Announce("Plot missed", reason);
                        return;
                    }
                    Plots.ResolveKernel(JsonString(text, "action"));
                    WorldClock.NoteAct("the kernel named the plot");
                });
                return;
            }
            if (evt == "party:data")
            {
                ApplyParty(text);
                return;
            }
            if (evt == "inheritance:data")
            {
                RunMain(() => ApplyInheritance(text));
                return;
            }
            if (evt == "dungeon:data")
            {
                if (JsonFlagFalse(text, "ok"))
                {
                    var reason = JsonString(text, "reason");
                    if (string.IsNullOrEmpty(reason)) reason = "hold refused";
                    HoldLocked = reason == "locked_out";
                    HoldLockReason = reason;
                    DungeonLine = reason;
                    ConcordiaHUD.Announce(reason == "locked_out" ? "Lockout" : "Hold refused", reason);
                    if (reason == "locked_out")
                        RunMain(() => DungeonGate.EjectIfInside());
                    return;
                }
                HoldLocked = false;
                HoldLockReason = "";
                var name = JsonNestedString(text, "name");
                if (string.IsNullOrEmpty(name)) name = JsonString(text, "name");
                var phase = JsonString(text, "phase");
                var mechanic = JsonString(text, "mechanic");
                if (string.IsNullOrEmpty(name)) name = "the hold";
                DungeonLine = name + (string.IsNullOrEmpty(phase) ? "" : " · " + phase);
                if (!string.IsNullOrEmpty(mechanic)) DungeonLine += " · " + mechanic;
                ConcordiaHUD.Announce(name, string.IsNullOrEmpty(phase) ? "the hold opened" : phase);
                var instanceId = JsonString(text, "instanceId");
                if (!string.IsNullOrEmpty(instanceId)) DungeonInstanceId = instanceId;
                var hp = JsonFloat(text, "hp", -1f);
                var maxHp = JsonFloat(text, "maxHp", 1f);
                RunMain(() => WorldBoss.BindState(name, hp, maxHp, phase, mechanic));
                return;
            }
            if (evt == "dungeon:hit:ack")
            {
                if (JsonFlagFalse(text, "ok"))
                {
                    var reason = JsonString(text, "reason");
                    if (!string.IsNullOrEmpty(reason))
                        RunMain(() => ConcordiaHUD.Announce("Hold", reason));
                    return;
                }
                var hpHit = JsonFloat(text, "bossHp", JsonFloat(text, "hp", -1f));
                var maxHit = JsonFloat(text, "bossMaxHp", JsonFloat(text, "maxHp", 1f));
                var phaseHit = JsonString(text, "phaseName");
                if (string.IsNullOrEmpty(phaseHit)) phaseHit = JsonString(text, "phase");
                var mechanicHit = JsonString(text, "mechanic");
                var nm = JsonString(text, "encounterId");
                RunMain(() =>
                {
                    WorldBoss.BindState(nm, hpHit, maxHit, phaseHit, mechanicHit);
                    if (JsonFlagTrue(text, "cleared")) WorldBoss.Live?.Fall();
                });
                return;
            }
            if (evt == "run:data")
            {
                RunMain(() => ApplyRun(text));
                return;
            }
            if (evt == "faction:war-declared")
            {
                var summary = JsonString(text, "summary");
                var move = JsonString(text, "move");
                var a = JsonString(text, "factionId");
                var b = JsonString(text, "targetFactionId");
                var line = summary;
                if (string.IsNullOrEmpty(line))
                    line = string.IsNullOrEmpty(a) ? "war declared" : a + " declared war" + (string.IsNullOrEmpty(b) ? "" : " on " + b);
                if (!string.IsNullOrEmpty(move) && move == "RAID" && string.IsNullOrEmpty(summary))
                    line = string.IsNullOrEmpty(a) ? "a raid" : a + " raids" + (string.IsNullOrEmpty(b) ? "" : " " + b);
                Consequence("faction", "War", line, true, 0.12f);
                RunMain(() =>
                {
                    RealmFill.MarkWar(a);
                    RealmFill.MarkWar(b);
                    AdaptiveScore.Apply("faction:war-declared");
                });
                return;
            }
            if (evt == "faction:alliance-formed")
            {
                var summary = JsonString(text, "summary");
                var a = JsonString(text, "factionId");
                var b = JsonString(text, "targetFactionId");
                var line = summary;
                if (string.IsNullOrEmpty(line))
                    line = string.IsNullOrEmpty(a) ? "an alliance formed" : a + " allied" + (string.IsNullOrEmpty(b) ? "" : " with " + b);
                Consequence("faction", "Alliance", line, true, -0.06f);
                RunMain(() => AdaptiveScore.Apply("faction:alliance-formed"));
                return;
            }
            if (evt == "faction:truce-sought")
            {
                var summary = JsonString(text, "summary");
                var a = JsonString(text, "factionId");
                var b = JsonString(text, "targetFactionId");
                var line = summary;
                if (string.IsNullOrEmpty(line))
                    line = string.IsNullOrEmpty(a) ? "a truce sought" : a + " sought truce" + (string.IsNullOrEmpty(b) ? "" : " with " + b);
                Consequence("faction", "Truce", line, true, -0.06f);
                return;
            }
            if (evt == "faction:strategy-move")
            {
                var move = JsonString(text, "move");
                var a = JsonString(text, "factionId");
                var b = JsonString(text, "target");
                if (string.IsNullOrEmpty(move)) return;
                var line = string.IsNullOrEmpty(a) ? move : a + " · " + move;
                if (!string.IsNullOrEmpty(b)) line += " → " + b;
                Consequence("faction", "Faction", line, false, 0f);
                return;
            }
            if (evt == "world:gathering-detected")
            {
                var loc = "";
                var n = 0;
                ForEachArrayObject(text, "gatherings", g =>
                {
                    if (n == 0) loc = JsonString(g, "location");
                    var c = JsonInt(g, "playerCount", 0);
                    if (c > n) n = c;
                });
                if (n <= 0) n = JsonArrayCount(text, "gatherings");
                if (n <= 0) return;
                var line = n + (n == 1 ? " soul gathered" : " souls gathered");
                if (!string.IsNullOrEmpty(loc)) line += " · " + loc;
                Consequence("social", "Gathering", line, true, 0f);
                RunMain(() =>
                {
                    ForEachArrayObject(text, "gatherings", g =>
                    {
                        GatheringTell.Place(JsonFloat(g, "x", 0f), JsonFloat(g, "y", 0f), JsonFloat(g, "z", 0f));
                    });
                });
                return;
            }
            if (evt == "world:boss-spawn")
            {
                var boss = JsonString(text, "bossTemplate");
                if (string.IsNullOrEmpty(boss)) boss = JsonString(text, "activeId");
                var line = string.IsNullOrEmpty(boss) ? "a world boss opened" : boss + " walks";
                Consequence("crisis", "World boss", line, true, 0.08f);
                RunMain(() => WorldBoss.Present(boss, JsonString(text, "activeId")));
                return;
            }
            if (evt == "world:season-transition")
            {
                var season = JsonString(text, "seasonName");
                var narrative = JsonString(text, "narrative");
                var year = JsonInt(text, "year", 0);
                var line = string.IsNullOrEmpty(narrative) ? (string.IsNullOrEmpty(season) ? "the season turned" : season) : narrative;
                if (year > 0 && string.IsNullOrEmpty(narrative)) line += " · year " + year;
                Consequence("season", "Season", line, true, 0f);
                return;
            }
            if (evt == "festival:started")
            {
                var name = JsonString(text, "name");
                if (string.IsNullOrEmpty(name)) name = JsonString(text, "festivalId");
                var line = string.IsNullOrEmpty(name) ? "a festival opened" : name;
                Consequence("season", "Festival", line, true, 0f);
                return;
            }
            if (evt == "npc:economy-batch")
            {
                var crafts = JsonInt(text, "crafts", 0);
                var trades = JsonInt(text, "trades", 0);
                var notable = JsonArrayCount(text, "notable");
                if (crafts <= 0 && trades <= 0 && notable <= 0) return;
                var line = "work · ";
                if (crafts > 0) line += crafts + " crafted";
                if (trades > 0) line += (crafts > 0 ? ", " : "") + trades + " traded";
                if (notable > 0 && crafts <= 0 && trades <= 0) line += notable + " notable";
                Consequence("economy", "Market", line, false, 0f);
                if (crafts > 0)
                {
                    var label = "";
                    ForEachArrayObject(text, "notable", row =>
                    {
                        if (!string.IsNullOrEmpty(label)) return;
                        if (JsonString(row, "kind") != "craft") return;
                        label = JsonString(row, "outcome");
                        if (string.IsNullOrEmpty(label)) label = JsonString(row, "actorId");
                    });
                    var stamp = label;
                    RunMain(() => CraftedTell.PlaceAtStation(stamp));
                }
                return;
            }
            if (evt == "npc:stress-break")
            {
                var trait = JsonString(text, "copingTrait");
                var who = JsonString(text, "npcId");
                var line = string.IsNullOrEmpty(trait) ? "someone broke" : "broke · " + trait;
                if (!string.IsNullOrEmpty(who)) line += " · " + who;
                Consequence("npc", "Broke", line, true, 0f);
                RunMain(() =>
                {
                    var guest = WorldPresence.FindGuest(who);
                    var life = guest ? guest.GetComponent<NpcLife>() : null;
                    if (life) life.Cope(trait);
                });
                return;
            }
            if (evt == "npc:migrated")
            {
                var npcId = JsonString(text, "npcId");
                var from = JsonString(text, "fromWorld");
                var to = JsonString(text, "toWorld");
                var line = string.IsNullOrEmpty(npcId) ? "someone crossed" : npcId;
                if (!string.IsNullOrEmpty(from) && !string.IsNullOrEmpty(to))
                    line += " · " + from + " → " + to;
                Consequence("npc", "Migration", line, false, 0f);
                RunMain(() => PresentMigration(npcId, from, to));
                return;
            }
            if (evt == "npc:funeral")
            {
                var deceased = JsonString(text, "deceasedId");
                var last = JsonString(text, "lastWords");
                var n = JsonArrayCount(text, "attendees");
                var line = string.IsNullOrEmpty(last) ? "a funeral" : last;
                if (n > 0) line += " · " + n + (n == 1 ? " mourner" : " mourners");
                Consequence("lineage", "Funeral", line, true, 0f);
                RunMain(() => PresentFuneral(text, deceased, last));
                return;
            }
            if (evt == "npc:wedding")
            {
                var n = JsonArrayCount(text, "attendees");
                var partner = JsonString(text, "partnerId");
                var line = string.IsNullOrEmpty(partner) ? "a wedding" : "married · " + partner;
                if (n > 0) line += " · " + n + (n == 1 ? " guest" : " guests");
                Consequence("social", "Wedding", line, true, 0f);
                RunMain(() => PresentWedding(text));
                return;
            }
            if (evt == "creature:born")
            {
                var child = JsonString(text, "childId");
                if (string.IsNullOrEmpty(child)) child = JsonString(text, "id");
                var gen = JsonInt(text, "generation", 0);
                var species = JsonString(text, "speciesId");
                var line = string.IsNullOrEmpty(species) ? "a birth" : species;
                if (gen > 0) line += " · gen " + gen;
                Consequence("ecology", "Born", line, true, 0f);
                RunMain(() => PresentCreatureBorn(text));
                return;
            }
            if (evt == "combat:chronicle")
            {
                var id = JsonString(text, "chronicleId");
                if (string.IsNullOrEmpty(id)) return;
                var title = JsonString(text, "title");
                var summary = JsonString(text, "summary");
                var line = string.IsNullOrEmpty(title) ? summary : title;
                if (string.IsNullOrEmpty(line)) line = "a bout was recorded";
                Consequence("combat", "Chronicle", line, false, 0f);
                RunMain(() => ChroniclePlaque.Place(id, title, summary));
                return;
            }
            if (evt == "boss:state")
            {
                var name = JsonString(text, "name");
                if (string.IsNullOrEmpty(name)) name = JsonString(text, "npcName");
                var phase = JsonString(text, "phase");
                var mechanic = JsonString(text, "mechanic");
                var hp = JsonFloat(text, "currentHp", JsonFloat(text, "hp", -1f));
                var maxHp = JsonFloat(text, "maxHp", 1f);
                RunMain(() => WorldBoss.BindState(name, hp, maxHp, phase, mechanic));
                return;
            }
            if (evt == "boss:phase-enter")
            {
                var name = JsonString(text, "npcName");
                var phase = JsonString(text, "phase");
                var line = string.IsNullOrEmpty(name) ? "phase" : name;
                if (!string.IsNullOrEmpty(phase)) line += " · " + phase;
                Consequence("crisis", "Phase", line, true, 0.04f);
                return;
            }
            if (evt == "kingdom:decree-enacted")
            {
                var kind = JsonString(text, "decreeKind");
                var line = string.IsNullOrEmpty(kind) ? "a decree enacted" : kind;
                Consequence("kingdom", "Decree", line, true, 0f);
                return;
            }
            if (evt == "kingdom:fallen")
            {
                var outcome = JsonString(text, "outcome");
                Consequence("kingdom", "Fallen", string.IsNullOrEmpty(outcome) ? "a kingdom fell" : outcome, true, 0.08f);
                return;
            }
            if (evt == "kingdom:contested")
            {
                var kind = JsonString(text, "contestKind");
                Consequence("kingdom", "Contested", string.IsNullOrEmpty(kind) ? "a throne contested" : kind, true, 0.04f);
                return;
            }
            if (evt == "dream:composed")
            {
                var n = JsonInt(text, "fragmentCount", 0);
                Consequence("dream", "Dream", n > 0 ? n + " fragments composed" : "a dream composed", false, 0f);
                return;
            }
            if (evt == "prediction:realised")
            {
                var outcome = JsonString(text, "outcome");
                Consequence("foresight", "Prediction", string.IsNullOrEmpty(outcome) ? "a prediction realised" : outcome, false, 0f);
                return;
            }
            if (evt == "world:refusal-field")
            {
                var kind = JsonString(text, "kind");
                var strength = JsonFloat(text, "strength", 0f);
                var line = string.IsNullOrEmpty(kind) ? "the field thickened" : kind;
                if (strength > 0f) line += " · " + strength.ToString("0.#");
                Consequence("refusal", "Field", line, true, 0f);
                return;
            }
            if (evt == "combat:dodge:ack")
                return;
            if (evt == "auth:error" || (evt == "error" && text.Contains("auth_required")))
                MarkDisconnected();
        }

        void ApplyDialogue(string json)
        {
            var id = JsonString(json, "requestId");
            if (string.IsNullOrEmpty(id)) return;
            if (!_dialogueWait.TryGetValue(id, out var wait)) return;
            if (JsonFlagFalse(json, "ok"))
            {
                wait.TrySetResult("");
                return;
            }
            wait.TrySetResult(JsonString(json, "text"));
        }

        /// <summary>
        /// Optional gateway dialogue line for the talk panel. Empty string is honest failure
        /// (no_gateway, timeout, or ok:false) — never a fabricated voice.
        /// </summary>
        /// <summary>
        /// Run a lens macro and await ITS reply (matched by requestId, which the
        /// gateway echoes). Returns the raw result JSON, or "" on timeout /
        /// disconnect — callers treat "" as "unknown", never as a success.
        /// </summary>
        /// <summary>
        /// P0-15: ask for the world's living residents so HubResidents
        /// can bind the crowd to the server's people. Kill-switch
        /// cf.net.livingHub (default on, landed live); off = no request,
        /// crowd keeps unlabeled names, nothing invented.
        /// </summary>
        async Task RequestLivingHub()
        {
            if (!ConcordiaFlags.Get(ConcordiaFlags.NetLivingHub, true)) return;
            await SendEvt("npc:residents", "{\"worldId\":\"" + Escape(worldId) + "\"}");
        }

        /// <summary>
        /// P0-14: ask the server to resolve one NPC strike on this
        /// player (`npc:attack`, server/lib/npc-attack.js). Fire and
        /// record: the `npc:attack:ack` frame lands in ServerStrikeAck.
        /// Only called behind cf.combat.serverAuthority (Hostile.cs);
        /// flag off, local resolution remains the behaviour. Returns
        /// false when not connected or no npc id — never fabricates
        /// a resolution locally.
        /// </summary>
        public async Task<bool> SendNpcAttack(string npcId)
        {
            if (!Connected || string.IsNullOrEmpty(npcId)) return false;
            try
            {
                await SendEvt("npc:attack",
                    "{\"npcId\":\"" + Escape(npcId)
                    + "\",\"worldId\":\"" + Escape(worldId) + "\"}");
                return true;
            }
            catch
            {
                return false;
            }
        }

        /// <summary>P0-23: ask the server for the last safe anchor.
        /// Flag off / not connected sends nothing, returns false.</summary>
        public async Task<bool> SendPlayerStateLoad()
        {
            if (!Connected || !PlayerStateSync.Enabled) return false;
            try
            {
                await SendEvt("player:state", "{\"action\":\"load\"}");
                return true;
            }
            catch { return false; }
        }

        /// <summary>P0-23: persist the player's current position as the
        /// last safe anchor. Flag off / no player sends nothing.</summary>
        public async Task<bool> SendPlayerStateSave()
        {
            var player = ConcordiaPlayer.Live;
            if (!Connected || !PlayerStateSync.Enabled || !player) return false;
            var p = player.transform.position;
            var inv = System.Globalization.CultureInfo.InvariantCulture;
            string F(float v) => v.ToString("R", inv);
            try
            {
                await SendEvt("player:state",
                    "{\"action\":\"save\",\"worldId\":\"" + Escape(worldId)
                    + "\",\"position\":{\"x\":" + F(p.x) + ",\"y\":" + F(p.y)
                    + ",\"z\":" + F(p.z) + "},\"yaw\":" + F(player.transform.eulerAngles.y) + "}");
                return true;
            }
            catch { return false; }
        }

        public async Task<string> LensRunAwait(string domain, string name, string inputJson = "{}", int timeoutMs = 8000)
        {
            if (!Connected) return "";
            var id = Guid.NewGuid().ToString("N");
            var wait = new TaskCompletionSource<string>();
            _lensWait[id] = wait;
            try
            {
                var body = "{\"domain\":\"" + Escape(domain)
                    + "\",\"name\":\"" + Escape(name)
                    + "\",\"requestId\":\"" + Escape(id)
                    + "\",\"input\":" + (string.IsNullOrEmpty(inputJson) ? "{}" : inputJson) + "}";
                await SendEvt("lens:run", body);
                var done = await Task.WhenAny(wait.Task, Task.Delay(timeoutMs, _cts.Token));
                return done == wait.Task ? wait.Task.Result : "";
            }
            catch
            {
                return "";
            }
            finally
            {
                _lensWait.Remove(id);
            }
        }

        /// <summary>Pass 2: one concordia:system dispatch over this
        /// socket. Master flag cf.net.systemClient AND the per-system
        /// catalog flag must be on, else NOTHING is sent and a local
        /// flag_off body returns (legacy behaviour untouched). Not
        /// Ready (offline / pre-hello) returns local no_gateway.
        /// Timeout returns local timeout. Server refusals
        /// (unknown_system, unknown_action, flag_off, auth_required,
        /// module reasons) return verbatim. Identity is injected by
        /// the gateway from the authenticated socket, never sent.</summary>
        public async Task<string> SystemRunAwait(string system, string action,
            string systemFlag, string inputJson = "{}", int timeoutMs = 8000)
        {
            var id = Guid.NewGuid().ToString("N");
            if (!ConcordiaFlags.On(ConcordiaFlags.NetSystemClient))
            {
                LastSystemReason = "flag_off";
                return ConcordiaSystemClient.LocalRefusalJson(
                    "flag_off", system, action, id, ConcordiaFlags.NetSystemClient);
            }
            if (!string.IsNullOrEmpty(systemFlag) && !ConcordiaFlags.On(systemFlag))
            {
                LastSystemReason = "flag_off";
                return ConcordiaSystemClient.LocalRefusalJson(
                    "flag_off", system, action, id, systemFlag);
            }
            if (!Ready)
            {
                LastSystemReason = "no_gateway";
                return ConcordiaSystemClient.LocalRefusalJson(
                    "no_gateway", system, action, id, systemFlag);
            }
            var wait = new TaskCompletionSource<string>();
            _systemWait[id] = wait;
            try
            {
                await SendEvt("concordia:system",
                    ConcordiaSystemClient.BuildSystemDataJson(
                        system, action, worldId, inputJson, id));
                var done = await Task.WhenAny(wait.Task, Task.Delay(timeoutMs));
                if (done != wait.Task)
                {
                    LastSystemReason = "timeout";
                    return ConcordiaSystemClient.LocalRefusalJson(
                        "timeout", system, action, id, systemFlag);
                }
                var raw = wait.Task.Result;
                LastSystemReason = raw != null && raw.Contains("\"ok\":false")
                    ? "refused" : "";
                return raw;
            }
            catch
            {
                LastSystemReason = "no_gateway";
                return ConcordiaSystemClient.LocalRefusalJson(
                    "no_gateway", system, action, id, systemFlag);
            }
            finally
            {
                _systemWait.Remove(id);
            }
        }

        /// <summary>Pass 2: fetch the concordia:systems catalog.
        /// Same gates as SystemRunAwait (master flag only).</summary>
        public async Task<string> SystemsCatalogAwait(int timeoutMs = 8000)
        {
            var id = Guid.NewGuid().ToString("N");
            if (!ConcordiaFlags.On(ConcordiaFlags.NetSystemClient))
            {
                LastSystemReason = "flag_off";
                return ConcordiaSystemClient.LocalRefusalJson(
                    "flag_off", "concordia:systems", "catalog", id,
                    ConcordiaFlags.NetSystemClient);
            }
            if (!Ready)
            {
                LastSystemReason = "no_gateway";
                return ConcordiaSystemClient.LocalRefusalJson(
                    "no_gateway", "concordia:systems", "catalog", id, "");
            }
            var wait = new TaskCompletionSource<string>();
            _systemWait[id] = wait;
            try
            {
                await SendEvt("concordia:systems",
                    ConcordiaSystemClient.BuildCatalogDataJson(id));
                var done = await Task.WhenAny(wait.Task, Task.Delay(timeoutMs));
                if (done != wait.Task)
                {
                    LastSystemReason = "timeout";
                    return ConcordiaSystemClient.LocalRefusalJson(
                        "timeout", "concordia:systems", "catalog", id, "");
                }
                return wait.Task.Result;
            }
            catch
            {
                LastSystemReason = "no_gateway";
                return ConcordiaSystemClient.LocalRefusalJson(
                    "no_gateway", "concordia:systems", "catalog", id, "");
            }
            finally
            {
                _systemWait.Remove(id);
            }
        }

        /// <summary>The account's saved Concordia character, or null if none / unreachable.</summary>
        public async Task<Appearance> LoadAccountCharacter(int timeoutMs = 5000)
        {
            var json = await LensRunAwait("appearance", "load_game_character", "{}", timeoutMs);
            if (string.IsNullOrEmpty(json) || JsonFlagFalse(json, "ok")) return null;
            // JsonObject would scan past a null value into a LATER object — check first.
            if (System.Text.RegularExpressions.Regex.IsMatch(json, "\"character\"\\s*:\\s*null")) return null;
            var obj = JsonObject(json, "character");
            if (string.IsNullOrEmpty(obj) || obj == "null") return null;
            try { return JsonUtility.FromJson<Appearance>(obj); }
            catch { return null; }
        }

        /// <summary>Save the character to the account (fire-and-forget; the local cache is separate).</summary>
        public Task SaveAccountCharacter(Appearance look)
        {
            if (look == null) return Task.CompletedTask;
            return LensRun("appearance", "save_game_character", "{\"character\":" + JsonUtility.ToJson(look) + "}");
        }

        public async Task<string> AskTwoB(string npcId, string npcName, string line, string text)
        {
            if (!Connected) return "";
            var id = Guid.NewGuid().ToString("N");
            var wait = new TaskCompletionSource<string>();
            _dialogueWait[id] = wait;
            try
            {
                await SendEvt("dialogue:request",
                    "{\"requestId\":\"" + Escape(id)
                    + "\",\"worldId\":\"" + Escape(worldId)
                    + "\",\"npcId\":\"" + Escape(npcId)
                    + "\",\"npcName\":\"" + Escape(npcName)
                    + "\",\"line\":\"" + Escape(line)
                    + "\",\"text\":\"" + Escape(text) + "\"}");
                var done = await Task.WhenAny(wait.Task, Task.Delay(12000, _cts.Token));
                return done == wait.Task ? wait.Task.Result : "";
            }
            catch
            {
                return "";
            }
            finally
            {
                _dialogueWait.Remove(id);
            }
        }

        void ApplyKingdom(string json)
        {
            SnapshotJson = json ?? "";
            if (JsonFlagFalse(json, "ok"))
            {
                var reason = JsonString(json, "reason");
                LastReason = string.IsNullOrEmpty(reason) ? "kingdom_export_unavailable" : reason;
                StatusJson = "{\"ok\":false,\"reason\":\"" + Escape(LastReason) + "\"}";
                HudLine = "";
                return;
            }
            var title = JsonString(json, "title");
            var staple = JsonNestedString(json, "staple");
            var n = JsonArrayCount(json, "settlements");
            if (string.IsNullOrEmpty(title)) title = worldId;
            if (string.IsNullOrEmpty(staple)) staple = "";
            LastReason = "";
            StatusJson = "{\"ok\":true,\"format\":\"concord-kingdom/v1\",\"world\":\""
                + Escape(title) + "\",\"staple\":\"" + Escape(staple)
                + "\",\"settlements\":" + n + "}";
            AbandonedCount = JsonInt(json, "abandonedCount");
            HudLine = title + " · kernel · " + staple
                + (n == 0 ? " · The Court is the city" : " · " + n + " settlements")
                + (AbandonedCount > 0 ? " · " + AbandonedCount + " remain abandoned" : "");
            CityAtlas.ApplyKernelStatuses(json);
        }

        static int JsonInt(string json, string key)
        {
            if (string.IsNullOrEmpty(json)) return 0;
            var needle = "\"" + key + "\":";
            var i = json.IndexOf(needle, System.StringComparison.Ordinal);
            if (i < 0) return 0;
            var rest = json.Substring(i + needle.Length).TrimStart();
            int n = 0, k = 0;
            while (k < rest.Length && rest[k] >= '0' && rest[k] <= '9')
            {
                n = n * 10 + (rest[k] - '0');
                k++;
            }
            return n;
        }

        void ApplyWorldSnapshot(string json)
        {
            if (JsonFlagFalse(json, "ok")) return;
            WorldClock.BindKernelClock(JsonFloat(json, "phase", WorldClock.Hour / 24f), JsonNestedString(json, "segment"));
            var w = JsonNestedString(json, "type");
            if (string.IsNullOrEmpty(w)) w = JsonString(json, "type");
            WorldClock.BindKernelWeather(w);
            if (ConcordiaHost.LeanPlay)
            {
                // Gossip live; PresentKernelCreatures/Ecology still skip (compile storm).
                var leanGossip = JsonArrayCount(json, "gossip");
                if (leanGossip > 0)
                {
                    var shown = 0;
                    ForEachArrayObject(json, "gossip", row =>
                    {
                        var summary = JsonString(row, "summary");
                        if (string.IsNullOrEmpty(summary)) return;
                        if (shown < 3)
                        {
                            WorldClock.PushFeed("gossip", summary);
                            shown++;
                        }
                    });
                }
                Debug.Log("[Concordia] LeanPlay: ApplyWorldSnapshot soft (gossip on; skip creatures/ecology)");
                return;
            }
            var gossipN = JsonArrayCount(json, "gossip");
            if (gossipN > 0)
            {
                var shown = 0;
                ForEachArrayObject(json, "gossip", row =>
                {
                    var summary = JsonString(row, "summary");
                    if (string.IsNullOrEmpty(summary)) return;
                    if (shown < 3)
                    {
                        WorldClock.PushFeed("gossip", summary);
                        shown++;
                    }
                    var a = WorldPresence.FindGuest(JsonString(row, "npcA"));
                    var b = WorldPresence.FindGuest(JsonString(row, "npcB"));
                    GossipEar.Attach(a, summary);
                    GossipEar.Attach(b, summary);
                    if (a && b)
                    {
                        var la = a.GetComponent<NpcLife>();
                        var lb = b.GetComponent<NpcLife>();
                        if (la) la.Notice(b.transform, 3f);
                        if (lb) lb.Notice(a.transform, 3f);
                    }
                });
            }
            var tombN = JsonArrayCount(json, "tombs");
            if (tombN > 0)
            {
                var said = false;
                ForEachArrayObject(json, "tombs", row =>
                {
                    var last = JsonString(row, "lastWords");
                    var npcId = JsonString(row, "npcId");
                    KernelTomb.Place(npcId, last, JsonFloat(row, "x", 0f), JsonFloat(row, "z", 0f));
                    if (said) return;
                    if (string.IsNullOrEmpty(last)) return;
                    WorldClock.PushFeed("lineage", "\"" + last + "\"");
                    said = true;
                });
            }
            ForEachArrayObject(json, "bosses", row =>
            {
                WorldBoss.Present(JsonString(row, "bossTemplate"), JsonString(row, "activeId"));
            });
            ForEachArrayObject(json, "gear", row =>
            {
                var name = JsonString(row, "name");
                var id = JsonString(row, "id");
                if (string.IsNullOrEmpty(id) && string.IsNullOrEmpty(name)) return;
                var labels = new System.Collections.Generic.List<string>();
                ForEachArrayObject(row, "affixes", a =>
                {
                    var lab = JsonString(a, "label");
                    if (!string.IsNullOrEmpty(lab)) labels.Add(lab);
                });
                KitBag.BindKernel(id, name, string.Join(" ", labels));
            });
            ForEachArrayObject(json, "chronicles", row =>
            {
                ChroniclePlaque.Place(
                    JsonString(row, "id"),
                    JsonString(row, "title"),
                    JsonString(row, "summary"));
            });
            PresentKernelCreatures(json);
            PresentEcology(json);
        }

        static void PresentFuneral(string json, string deceasedId, string lastWords)
        {
            var tomb = KernelTomb.Place(deceasedId, lastWords,
                JsonFloat(json, "tombX", 0f), JsonFloat(json, "tombZ", 0f));
            int of = Mathf.Max(1, JsonArrayCount(json, "attendees"));
            int slot = 0;
            int matched = 0;
            ForEachArrayObject(json, "attendees", row =>
            {
                var id = JsonString(row, "id");
                var guest = WorldPresence.FindGuest(id);
                var life = guest ? guest.GetComponent<NpcLife>() : null;
                var i = slot;
                slot++;
                if (!life) return;
                matched++;
                if (tomb)
                    life.Attend(tomb.transform.position, tomb.transform, i, of, 28f);
            });
            if (matched > 0 && tomb) GatheringTell.PlaceAt(tomb.transform.position);
        }

        static void PresentWedding(string json)
        {
            var dest = WeddingGround();
            int of = Mathf.Max(1, JsonArrayCount(json, "attendees"));
            int slot = 0;
            int matched = 0;
            Transform face = null;
            var plaza = GameObject.Find("PlazaPad");
            if (plaza) face = plaza.transform;
            ForEachArrayObject(json, "attendees", row =>
            {
                var id = JsonString(row, "id");
                var guest = WorldPresence.FindGuest(id);
                var life = guest ? guest.GetComponent<NpcLife>() : null;
                var i = slot;
                slot++;
                if (!life) return;
                matched++;
                life.Attend(dest, face, i, of, 32f);
            });
            if (matched > 0) GatheringTell.PlaceAt(dest);
        }

        static CreatureCard CardFromJson(string json)
        {
            var id = JsonString(json, "childId");
            if (string.IsNullOrEmpty(id)) id = JsonString(json, "id");
            var x = JsonFloat(json, "x", float.NaN);
            var z = JsonFloat(json, "z", float.NaN);
            return new CreatureCard
            {
                id = id,
                speciesId = JsonString(json, "speciesId"),
                topology = JsonString(json, "topology"),
                parentA = JsonString(json, "parentA"),
                parentB = JsonString(json, "parentB"),
                dominant = JsonString(json, "dominant"),
                variant = JsonString(json, "variant"),
                affinity = JsonString(json, "affinity"),
                gaitKind = JsonString(json, "gaitKind"),
                lifestyle = JsonString(json, "lifestyle"),
                massKg = JsonFloat(json, "massKg", -1f),
                heightM = JsonFloat(json, "heightM", -1f),
                walkMps = JsonFloat(json, "walkMps", -1f),
                stability = JsonFloat(json, "stability", -1f),
                generation = JsonInt(json, "generation", 0),
                predator = JsonFlagTrue(json, "predator"),
                fly = JsonFlagTrue(json, "fly"),
                x = x,
                z = z,
                hasXz = !float.IsNaN(x) && !float.IsNaN(z),
            };
        }

        static void PresentCreatureBorn(string json)
        {
            var card = CardFromJson(json);
            if (string.IsNullOrEmpty(card.id)) return;
            var root = UnityEngine.Object.FindFirstObjectByType<WorldBuilder>();
            var parent = root ? root.transform : null;
            var world = Canon.Get(WorldClock.World);
            var go = CreatureCompiler.PresentKernel(parent, card, world);
            if (go) WorldClock.PushFeed("ecology", card.speciesId + " gen " + card.generation);
        }

        static void PresentKernelCreatures(string json)
        {
            var n = JsonArrayCount(json, "creatures");
            if (n <= 0) return;
            var root = UnityEngine.Object.FindFirstObjectByType<WorldBuilder>();
            var parent = root ? root.transform : null;
            var world = Canon.Get(WorldClock.World);
            var shown = 0;
            ForEachArrayObject(json, "creatures", row =>
            {
                if (shown >= 12) return;
                var card = CardFromJson(row);
                if (string.IsNullOrEmpty(card.id)) return;
                if (CreatureCompiler.PresentKernel(parent, card, world)) shown++;
            });
        }

        static void PresentEcology(string json)
        {
            var n = JsonArrayCount(json, "ecology");
            if (n <= 0) return;
            var shown = 0;
            ForEachArrayObject(json, "ecology", row =>
            {
                if (shown >= 3) return;
                var species = JsonString(row, "speciesId");
                if (string.IsNullOrEmpty(species)) return;
                var count = JsonInt(row, "count", 0);
                var target = JsonInt(row, "target", 0);
                var biome = JsonString(row, "biome");
                var line = species + " ×" + count;
                if (target > 0) line += "/" + target;
                if (!string.IsNullOrEmpty(biome)) line += " · " + biome;
                WorldClock.PushFeed("ecology", line);
                shown++;
            });
        }

        static Vector3 WeddingGround()
        {
            var tavern = BuildingPlace.Nearest(Vector3.zero, "tavern");
            if (tavern) return tavern.door;
            var plaza = GameObject.Find("PlazaPad");
            if (plaza) return plaza.transform.position;
            return Vector3.zero;
        }

        static void PresentMigration(string npcId, string fromWorld, string toWorld)
        {
            var guest = WorldPresence.FindGuest(npcId);
            var life = guest ? guest.GetComponent<NpcLife>() : null;
            if (!life) return;
            var here = WorldBook.Folder(WorldClock.World);
            if (toWorld == here)
            {
                life.HeadFor(Canon.Spawn);
                return;
            }
            var gate = WorldPresence.GateToward(toWorld);
            if (gate) life.HeadFor(gate.transform.position);
            else if (fromWorld == here)
            {
                gate = WorldPresence.GateToward(fromWorld);
                if (gate) life.HeadFor(gate.transform.position);
            }
        }

        void Consequence(string channel, string title, string line, bool announce, float heatDelta)
        {
            Concordia.GameplayCore.GameplayCoreBridge.Live?.RecordConsequence(channel, title, title, line, "kernel", null, null, heatDelta);
            RunMain(() =>
            {
                WorldClock.PushFeed(channel, line);
                if (announce) ConcordiaHUD.Announce(title, line);
                if (heatDelta != 0f)
                    WorldClock.FactionHeat = Mathf.Clamp01(WorldClock.FactionHeat + heatDelta);
            });
        }

        void ApplyCombatFeel(string json, bool impact)
        {
            var target = JsonString(json, "targetId");
            var atk = JsonString(json, "attackerId");
            var dmg = JsonFloat(json, "damage", JsonFloat(json, "amount", 8f));
            var skillKey = JsonString(json, "skillKey");
            if (string.IsNullOrEmpty(skillKey)) skillKey = JsonString(json, "skillId");
            var mom = JsonFloat(json, "impactMomentum", 0f);
            if (mom <= 0f) mom = JsonFloat(json, "knockback", 0f);
            var kb = mom > 0f ? Mathf.Clamp(mom * 0.12f, 0.05f, 2.4f) : -1f;
            var player = ConcordiaPlayer.Live;
            var kick = SkillLattice.KickMul(skillKey);
            var feel = player ? player.GetComponent<CombatFeel>() : null;
            if (player && !string.IsNullOrEmpty(_userId) && target == _userId)
                player.TakeHit(Mathf.Max(1f, dmg), string.IsNullOrEmpty(atk) ? "a blow" : atk, kb);
            else
            {
                feel?.Strike(impact, true, kick, skillKey);
                if (impact && feel && kb > 0f) feel.ApplyAck(true, kb, false, false);
            }
            NpcLife.NoteKernelThreat(player ? player.transform.position : Vector3.zero);
            if (!string.IsNullOrEmpty(skillKey))
                WorldClock.NoteAct(skillKey + (impact ? " · impact" : " · steel"));
            else if (impact)
                WorldClock.NoteAct("steel");
        }

        void ApplyInheritance(string json)
        {
            if (JsonFlagFalse(json, "ok"))
            {
                var reason = JsonString(json, "reason");
                if (!string.IsNullOrEmpty(reason)) WorldClock.NoteAct(reason);
                return;
            }
            var heir = JsonString(json, "heirName");
            if (string.IsNullOrEmpty(heir)) heir = JsonString(json, "heir_name");
            var n = JsonArrayCount(json, "links");
            var kinds = new System.Collections.Generic.List<string>();
            ForEachArrayObject(json, "links", link =>
            {
                var k = JsonString(link, "inherited_kind");
                if (!string.IsNullOrEmpty(k) && !kinds.Contains(k)) kinds.Add(k);
            });
            var line = string.IsNullOrEmpty(heir) ? "the thread holds" : heir + " carries the thread";
            if (kinds.Count > 0) line += " · " + string.Join(", ", kinds);
            else if (n <= 0) line += " · nothing passed";
            WorldClock.NoteAct(line);
            ConcordiaHUD.Announce("Heir rose", line);
        }

        /// <summary>
        /// Consume scene:data for live kernel buildings. Hub look stays local
        /// (FreePacks / WorldBuilder). Empty nodes stay empty — never fabricated.
        /// The hub portal list in enrichScene is Three.js-scale scaffold and
        /// must not stomp the authored Ring of Doors.
        /// </summary>
        void ApplyScene(string json)
        {
if (JsonFlagFalse(json, "ok"))
            {
                var reason = JsonString(json, "reason");
                if (!string.IsNullOrEmpty(reason) && string.IsNullOrEmpty(HudLine))
                    LastReason = reason;
                return;
            }
            // The slug is the server's folder id ("concordia-hub", "concord-link-frontier",
            // …), not the C# enum name — a request/response pair can also straddle a travel,
            // so trust the payload's own worldId rather than assuming "whatever world we're
            // in now". Falls back to the current world only if the field is somehow absent.
            var slug = JsonString(json, "worldId");
            if (!WorldBook.TryParseFolder(slug, out var world))
                world = WorldClock.World;

            WorldBuilder.ClearKernelLive(world);
            var n = JsonArrayCount(json, "nodes");
            if (n <= 0) return;
            if (world == Concordia.WorldId.Hub || ConcordiaHost.LeanPlay)
            {
                // Court/full Play uses the same staged realization as LeanPlay:
                // roads first, then nearest real SettlementCompiler buildings.
                // No cube stubs — PlaceKernelBuildingTask now CompileOne.
                var leanCap = ConcordiaHost.LeanApplySceneCap;
                var batch = new System.Collections.Generic.List<string>(leanCap);
                ForEachArrayObject(json, "nodes", node =>
                {
                    if (batch.Count < leanCap) batch.Add(node);
                });
                // Nearest Canon.Spawn first so the camera sees real architecture soonest.
                batch.Sort((a, b) =>
                {
                    var pa = JsonVec3(JsonObject(a, "transform"), "translation");
                    var pb = JsonVec3(JsonObject(b, "transform"), "translation");
                    var da = (pa - Canon.Spawn).sqrMagnitude;
                    var db = (pb - Canon.Spawn).sqrMagnitude;
                    return da.CompareTo(db);
                });
                var realizeCap = ConcordiaHost.LeanRealizeBuildingCap;
                if (batch.Count > realizeCap) batch.RemoveRange(realizeCap, batch.Count - realizeCap);
                Debug.Log("[Concordia] Court staged ApplyScene realize queue=" + batch.Count + " (of " + n + " raw, roads+CompileOne)");
                if (_sceneApplyCo != null) StopCoroutine(_sceneApplyCo);
                _sceneApplyCo = StartCoroutine(RealizeSceneStaged(world, batch));
                return;
            }
            ForEachArrayObject(json, "nodes", node =>
            {
                var id = JsonString(node, "id");
                var type = JsonString(node, "type");
                var name = JsonString(node, "name");
                var material = JsonString(node, "material");

                // scene-export.js nests the transform: { transform: { translation, rotationY,
                // scale } }. Reading these keys straight off `node` (the prior code) always
                // missed and silently defaulted every kernel building to (0,0,0) — a bug
                // masked for months by PlaceKernelBuilding's own dead GameObject.Find("World").
                var xform = JsonObject(node, "transform");
                var pos = JsonVec3(xform, "translation");
                var yaw = JsonFloat(xform, "rotationY", 0f);
                var scale = JsonVec3(xform, "scale");

                var extras = JsonObject(node, "extras");
                var state = JsonString(extras, "state");
                var floors = JsonInt(extras, "floors", 1);
                var purpose = JsonString(extras, "purpose");
                var districtId = JsonString(extras, "district_id");

                WorldBuilder.PlaceKernelBuilding(world, id, type, name, material, pos, yaw, scale,
                                                 state, floors, purpose, districtId);
            });
        }


        Coroutine _sceneApplyCo;

        System.Collections.IEnumerator RealizeSceneStaged(WorldId world, System.Collections.Generic.List<string> nodes)
        {
            // Phase 1 — road skeleton (no yield inside try/catch — CS1626).
            System.Threading.Tasks.Task<int> roadTask = null;
            try
            {
                var chunk = WorldBuilder.ChunkRootPublic(world);
                if (!chunk) chunk = transform;
                SettlementDef def = null;
                foreach (var s in WorldGeography.Settlements(world))
                { def = s; break; }
                if (def != null)
                    roadTask = SettlementCompiler.CompileRoadsOnly(chunk, world, def, null);
                else
                    Debug.LogWarning("[Concordia] LeanPlay: no SettlementDef for roads on " + world);
            }
            catch (System.Exception ex)
            { Debug.LogWarning("[Concordia] LeanPlay: realize roads kick failed: " + ex.Message); }

            if (roadTask != null)
            {
                while (!roadTask.IsCompleted) yield return null;
                if (roadTask.IsFaulted)
                    Debug.LogWarning("[Concordia] LeanPlay: realize roads faulted: " + roadTask.Exception?.GetBaseException().Message);
                else
                    Debug.Log("[Concordia] LeanPlay: realize roads done paved=" + roadTask.Result);
            }

            // Phase 2 — building modules one CompileOne at a time.
            int placed = 0;
            var gap = ConcordiaHost.LeanCompileFrameGap;
            for (var i = 0; i < nodes.Count; i++)
            {
                var node = nodes[i];
                var id = JsonString(node, "id");
                var type = JsonString(node, "type");
                var name = JsonString(node, "name");
                var material = JsonString(node, "material");
                var xform = JsonObject(node, "transform");
                var pos = JsonVec3(xform, "translation");
                var yaw = JsonFloat(xform, "rotationY", 0f);
                var scale = JsonVec3(xform, "scale");
                var extras = JsonObject(node, "extras");
                System.Threading.Tasks.Task task = null;
                try
                {
                    task = WorldBuilder.PlaceKernelBuildingTask(world, id, type, name, material, pos, yaw, scale,
                        JsonString(extras, "state"), JsonInt(extras, "floors", 1),
                        JsonString(extras, "purpose"), JsonString(extras, "district_id"));
                }
                catch (System.Exception ex)
                { Debug.LogWarning("[Concordia] LeanPlay: CompileOne kick failed: " + ex.Message); }
                if (task != null)
                {
                    var wait = 0;
                    while (!task.IsCompleted)
                    {
                        wait++;
                        // Soft timeout: one building should not freeze Play forever.
                        if (wait > 180)
                        {
                            Debug.LogWarning("[Concordia] LeanPlay: CompileOne soft-timeout id=" + id);
                            break;
                        }
                        yield return null;
                    }
                    if (task.IsCompleted && !task.IsFaulted)
                    {
                        placed++;
                        Debug.Log("[Concordia] LeanPlay: CompileOne placed=" + placed + "/" + nodes.Count + " id=" + id);
                        var chunk = WorldBuilder.ChunkRootPublic(world);
                        var holder = chunk ? chunk.Find("KernelLive") : null;
                        var compiled = holder
                            ? holder.Find(string.IsNullOrEmpty(id) ? "KernelBuilding" : "KernelBuilding_" + id)
                            : null;
                        // Idempotent; CompileOne already dresses — re-hit nearest 12 only.
                        if (compiled && placed <= 12)
                            SettlementCompiler.DressBuilding(compiled.gameObject, world);
                    }
                }
                for (var g = 0; g < gap; g++) yield return null;
            }
            Debug.Log("[Concordia] Court staged ApplyScene realize done buildings=" + placed);
            _sceneApplyCo = null;
        }

        System.Collections.IEnumerator ApplySceneNodesStaged(WorldId world, System.Collections.Generic.List<string> nodes)
        {
            int placed = 0;
            const int perFrame = 6;
            for (var i = 0; i < nodes.Count; )
            {
                var budget = perFrame;
                while (budget-- > 0 && i < nodes.Count)
                {
                    var node = nodes[i++];
                    var id = JsonString(node, "id");
                    var type = JsonString(node, "type");
                    var name = JsonString(node, "name");
                    var material = JsonString(node, "material");
                    var xform = JsonObject(node, "transform");
                    var pos = JsonVec3(xform, "translation");
                    var yaw = JsonFloat(xform, "rotationY", 0f);
                    var scale = JsonVec3(xform, "scale");
                    var extras = JsonObject(node, "extras");
                    var state = JsonString(extras, "state");
                    var floors = JsonInt(extras, "floors", 1);
                    var purpose = JsonString(extras, "purpose");
                    var districtId = JsonString(extras, "district_id");
                    System.Threading.Tasks.Task task = null;
                    try
                    {
                        task = WorldBuilder.PlaceKernelBuildingTask(world, id, type, name, material, pos, yaw, scale,
                                                         state, floors, purpose, districtId);
                    }
                    catch (System.Exception ex)
                    { Debug.LogWarning("[Concordia] LeanPlay: PlaceKernelBuilding failed: " + ex.Message); }
                    if (task != null)
                    {
                        while (!task.IsCompleted) yield return null;
                        if (!task.IsFaulted) placed++;
                    }
                }
                yield return null;
            }
            Debug.Log("[Concordia] LeanPlay: ApplyScene staged done placed=" + placed);
            _sceneApplyCo = null;
        }

        void ApplyLensResult(string json)
        {
            if (JsonFlagFalse(json, "ok")) return;
            var lensName = JsonString(json, "lensName");
            var catalogCount = JsonInt(json, "catalogCount", 0);
            if (lensName != "mastery" && catalogCount <= 0) return;
            SkillLattice.Reset();
            ForEachArrayObject(json, "groups", groupJson =>
            {
                var group = JsonString(groupJson, "group");
                ForEachArrayObject(groupJson, "skills", skillJson =>
                {
                    SkillLattice.Add(new SkillLattice.Row
                    {
                        skillType = JsonString(skillJson, "skillType"),
                        group = string.IsNullOrEmpty(JsonString(skillJson, "group")) ? group : JsonString(skillJson, "group"),
                        tier = JsonString(skillJson, "tier"),
                        element = JsonNestedString(skillJson, "element"),
                        preset = JsonString(skillJson, "preset"),
                        level = JsonInt(skillJson, "level", 0),
                        cameraKickPx = JsonInt(skillJson, "cameraKickPx", 0),
                        potency = JsonFloat(skillJson, "potency", 1f),
                        glow = JsonFloat(skillJson, "glow", 0.4f),
                        finisher = skillJson.IndexOf("\"finisherFlourish\":true", System.StringComparison.Ordinal) >= 0
                            || skillJson.IndexOf("\"finisherUnlocked\":true", System.StringComparison.Ordinal) >= 0,
                    });
                });
            });
            SkillLattice.Bind(catalogCount, JsonInt(json, "trainedCount", 0));
            if (SkillLattice.FromKernel)
                WorldClock.NoteAct(SkillLattice.CatalogCount + " skills · kernel");
        }

        void ApplyRun(string json)
        {
            if (JsonFlagFalse(json, "ok"))
            {
                var reason = JsonString(json, "reason");
                if (string.IsNullOrEmpty(reason)) reason = JsonString(json, "error");
                RunLine = "";
                WorldClock.NoteAct(string.IsNullOrEmpty(reason) ? "run refused" : "run · " + reason);
                ConcordiaHUD.Announce("Run refused", string.IsNullOrEmpty(reason) ? "no_db" : reason);
                return;
            }
            var kind = JsonString(json, "kind");
            if (string.IsNullOrEmpty(kind)) kind = "run";
            var n = JsonArrayCount(json, "roster");
            if (n <= 0) n = JsonInt(json, "count", 1);
            var joined = json.IndexOf("\"joined\":true", System.StringComparison.Ordinal) >= 0;
            var wave = JsonInt(json, "wave", 0);
            var line = kind.ToUpperInvariant();
            if (joined) line += "  ·  joined";
            if (wave > 0) line += "  ·  wave " + wave;
            line += n <= 1 ? "  ·  you" : "  ·  " + n + " in the run";
            RunLine = line;
            WorldClock.NoteAct(line);
            ConcordiaHUD.Announce(kind, joined ? "joined the party run" : "run opened");
        }

        public Task LensRun(string domain, string name, string inputJson = "{}")
        {
            var body = "{\"domain\":\"" + Escape(domain)
                + "\",\"name\":\"" + Escape(name)
                + "\",\"input\":" + (string.IsNullOrEmpty(inputJson) ? "{}" : inputJson) + "}";
            return SendEvt("lens:run", body);
        }

        public Task AcceptQuest(string worldId, string questId)
        {
            if (string.IsNullOrEmpty(questId)) return Task.CompletedTask;
            var world = string.IsNullOrEmpty(worldId) ? this.worldId : worldId;
            return LensRun("quests", "accept",
                "{\"questId\":\"" + Escape(questId) + "\",\"worldId\":\"" + Escape(world) + "\"}");
        }

        public Task RecordQuestProgress(string worldId, string questId, string type, string target)
        {
            if (string.IsNullOrEmpty(type) || string.IsNullOrEmpty(target)) return Task.CompletedTask;
            var world = string.IsNullOrEmpty(worldId) ? this.worldId : worldId;
            var q = string.IsNullOrEmpty(questId) ? "" : "\"questId\":\"" + Escape(questId) + "\",";
            return LensRun("quests", "recordProgress",
                "{" + q + "\"type\":\"" + Escape(type) + "\",\"target\":\"" + Escape(target)
                + "\",\"worldId\":\"" + Escape(world) + "\"}");
        }

        public Task CheckQuestCompletion(string worldId, string questId)
        {
            if (string.IsNullOrEmpty(questId)) return Task.CompletedTask;
            var world = string.IsNullOrEmpty(worldId) ? this.worldId : worldId;
            return LensRun("quests", "checkCompletion",
                "{\"questId\":\"" + Escape(questId) + "\",\"worldId\":\"" + Escape(world) + "\"}");
        }

        public Task VoiceJoin(string visitId) =>
            SendEvt("webrtc:join", "{\"visitId\":\"" + Escape(visitId) + "\"}");

        public Task VoiceLeave(string visitId) =>
            SendEvt("webrtc:leave", "{\"visitId\":\"" + Escape(visitId) + "\"}");

        public Task RequestKingdom(string nextWorldId)
        {
            if (!string.IsNullOrEmpty(nextWorldId)) worldId = nextWorldId;
            return SendEvt("kingdom:request", "{\"worldId\":\"" + Escape(worldId) + "\"}");
        }

        /// <summary>
        /// SoftEnter / Travel join. Stamps folder even if kitchen is late so
        /// AfterOpen / retry send the world Concordia is actually in.
        /// </summary>
        public static Task JoinWorld(string folder)
        {
            var live = Live;
            if (live == null) return Task.CompletedTask;
            return live.RequestScene(folder);
        }

        public async Task RequestScene(string nextWorldId)
        {
            if (!string.IsNullOrEmpty(nextWorldId)) worldId = nextWorldId;
            if (!Connected)
            {
                await EnsureConnected();
                return;
            }
            await SendEvt("scene:request", "{\"worldId\":\"" + Escape(worldId) + "\"}");
            await SendEvt("kingdom:request", "{\"worldId\":\"" + Escape(worldId) + "\"}");
            await SendEvt("room:join", "{\"room\":\"world:" + Escape(worldId) + "\"}");
            await SendEvt("party:request", "{\"worldId\":\"" + Escape(worldId) + "\"}");
            await SendEvt("world:snapshot", "{\"worldId\":\"" + Escape(worldId) + "\"}");
            await RequestLivingHub();
            await LensRun("skills", "mastery");
        }

        void PresentAgentSoul(string text, bool spawn)
        {
            if (JsonFlagFalse(text, "ok"))
            {
                var why = JsonString(text, "reason");
                if (why == "not_found")
                {
                    PlayerPrefs.DeleteKey("concordia-agent-character");
                    _ = CreateAgentCharacter("grok-bot");
                    return;
                }
                ConcordiaHUD.Announce("agent", string.IsNullOrEmpty(why) ? "no soul" : why);
                return;
            }
            var id = JsonString(text, "characterId");
            if (string.IsNullOrEmpty(id)) return;
            PlayerPrefs.SetString("concordia-agent-character", id);
            if (!spawn)
            {
                _ = BindAgentCharacter(id);
                return;
            }
            var appearance = JsonObject(text, "appearance");
            var pose = JsonObject(text, "pose");
            var look = AppearanceStore.HasSaved ? AppearanceStore.Load() : new Appearance();
            var name = JsonString(appearance, "displayName");
            if (string.IsNullOrEmpty(name)) name = JsonString(text, "displayName");
            look.displayName = string.IsNullOrEmpty(name) ? "Grok" : name;
            var player = ConcordiaPlayer.Live;
            var beside = player ? player.transform.position + player.transform.right * 1.8f : Canon.Spawn;
            var x = JsonFloat(pose, "x", float.NaN);
            var y = JsonFloat(pose, "y", float.NaN);
            var z = JsonFloat(pose, "z", float.NaN);
            var parked = !float.IsNaN(x) && !float.IsNaN(z) && (Mathf.Abs(x) + Mathf.Abs(z) > 0.5f);
            var pos = parked
                ? new Vector3(x, float.IsNaN(y) ? beside.y : y, z)
                : beside;
            var yaw = JsonFloat(pose, "yaw", player ? player.transform.eulerAngles.y : 180f);
            var av = AgentAvatar.Present(id, look, pos, yaw);
            if (av && av.Motor)
            {
                var dummy = AgentMotor.NearestDummy(pos);
                av.Motor.ApplyIntent("train_arena", Canon.Arena, dummy ? dummy.transform : null, "cautious");
            }
        }

        void StampPresenterWorld()
        {
            var player = ConcordiaPlayer.Live;
            if (player) worldId = WorldBook.Folder(player.world);
            else worldId = WorldBook.Folder(WorldClock.World);
        }

        public void RestoreAgentSoul()
        {
            var last = PlayerPrefs.GetString("concordia-agent-character", "");
            if (string.IsNullOrEmpty(last))
            {
                if (ConcordiaHost.LeanPlay)
                    Debug.Log("[Concordia] LeanPlay: RestoreAgentSoul no saved character");
                return;
            }
            if (ConcordiaHost.LeanPlay)
                Debug.Log("[Concordia] LeanPlay: RestoreAgentSoul bind id=" + last + " (PresentAgentSoul live)");
            _ = BindAgentCharacter(last);
        }

        void ApplyAgentIntent(string text)
        {
            var av = AgentAvatar.Live;
            if (!av || av.Motor == null) return;
            var goal = JsonString(text, "goal");
            var gate = JsonString(text, "gate");
            if (!string.IsNullOrEmpty(gate)) av.Motor.GotoGate(gate);
            Transform engage = null;
            if (goal == "train_arena")
            {
                var dummy = AgentMotor.NearestDummy(av.transform.position);
                if (dummy) engage = dummy.transform;
            }
            av.Motor.ApplyIntent(goal, null, engage, JsonString(text, "stance"));
        }

        public Task SendMove(float x, float y, float z, string cityId)
        {
            // MU-04 client guard (flag-gated): a superseded stream stops.
            if (_streamSuperseded && ConcordiaFlags.On(ConcordiaFlags.MmoSingleStream))
                return Task.CompletedTask;
            return SendEvt("player:move", "{\"cityId\":\"" + Escape(cityId) + "\",\"x\":" + x + ",\"y\":" + y + ",\"z\":" + z + ",\"direction\":0}");
        }

        public Task CreateAgentCharacter(string assistantId, string charter = null)
        {
            if (string.IsNullOrEmpty(assistantId)) assistantId = "grok-bot";
            var look = AppearanceStore.HasSaved ? AppearanceStore.Load() : new Appearance();
            look.displayName = string.IsNullOrEmpty(look.displayName) ? "Grok" : look.displayName;
            var json = "{\"assistantId\":\"" + Escape(assistantId)
                + "\",\"worldId\":\"" + Escape(worldId)
                + "\",\"charter\":\"" + Escape(charter ?? "Patrol Unburned Court. Train in the Arena.")
                + "\",\"appearance\":{\"displayName\":\"" + Escape(look.displayName) + "\"}}";
            return SendEvt("character:create", json);
        }

        public Task BindAgentCharacter(string characterId)
        {
            return SendEvt("character:bind", "{\"characterId\":\"" + Escape(characterId)
                + "\",\"sessionId\":\"" + Escape(string.IsNullOrEmpty(_userId) ? "unity-local-guest" : _userId) + "\"}");
        }

        public Task UnbindAgentCharacter(string characterId, Vector3 pose, float yaw)
        {
            return SendEvt("character:unbind", "{\"characterId\":\"" + Escape(characterId)
                + "\",\"worldId\":\"" + Escape(worldId)
                + "\",\"x\":" + pose.x.ToString(System.Globalization.CultureInfo.InvariantCulture)
                + ",\"y\":" + pose.y.ToString(System.Globalization.CultureInfo.InvariantCulture)
                + ",\"z\":" + pose.z.ToString(System.Globalization.CultureInfo.InvariantCulture)
                + ",\"yaw\":" + yaw.ToString(System.Globalization.CultureInfo.InvariantCulture) + "}");
        }

        public Task SendAgentIntent(string characterId, string goal, string gate = null)
        {
            var json = "{\"characterId\":\"" + Escape(characterId) + "\",\"goal\":\"" + Escape(goal ?? "idle") + "\"";
            if (!string.IsNullOrEmpty(gate)) json += ",\"goto\":{\"gate\":\"" + Escape(gate) + "\"}";
            json += "}";
            return SendEvt("agent:intent", json);
        }

        public Task SendAttack(string targetId, float baseDamage = 20, float range = 5, string weapon = "sword", float x = 0, float z = 0, string skillId = null)
        {
            if (string.IsNullOrEmpty(skillId)) skillId = SkillLattice.ActiveSkill;
            if (string.IsNullOrEmpty(skillId)) skillId = "swords";
            return SendEvt("combat:attack", "{\"targetId\":\"" + Escape(targetId)
                + "\",\"baseDamage\":" + baseDamage
                + ",\"range\":" + range
                + ",\"weapon\":\"" + Escape(weapon)
                + "\",\"skillId\":\"" + Escape(skillId)
                + "\",\"worldId\":\"" + Escape(worldId)
                + "\",\"x\":" + x.ToString(System.Globalization.CultureInfo.InvariantCulture)
                + ",\"z\":" + z.ToString(System.Globalization.CultureInfo.InvariantCulture) + "}");
        }

        public Task SendDodge(bool parry = false, string action = null)
        {
            if (string.IsNullOrEmpty(action)) action = parry ? "parry" : "dodge";
            return SendEvt("combat:dodge",
                "{\"wasParry\":" + (parry ? "true" : "false")
                + ",\"action\":\"" + Escape(action) + "\"}");
        }

        public Task SendGift(string npcId, string itemId, string itemName, string archetype) =>
            SendEvt("gift:give",
                "{\"npcId\":\"" + Escape(npcId)
                + "\",\"itemId\":\"" + Escape(itemId)
                + "\",\"itemName\":\"" + Escape(itemName)
                + "\",\"archetype\":\"" + Escape(archetype)
                + "\",\"worldId\":\"" + Escape(worldId) + "\"}");

        public Task SendIntervene(string schemeId, string action) =>
            SendEvt("scheme:intervene",
                "{\"schemeId\":\"" + Escape(schemeId) + "\",\"action\":\"" + Escape(action) + "\"}");

        public Task SendInheritance(string heirId, string deceasedId) =>
            SendEvt("inheritance:request",
                "{\"heirId\":\"" + Escape(heirId) + "\",\"deceasedId\":\"" + Escape(deceasedId) + "\"}");

        public Task SendDungeonOpen(string encounterId) =>
            SendEvt("dungeon:open",
                "{\"encounterId\":\"" + Escape(encounterId)
                + "\",\"worldId\":\"" + Escape(worldId) + "\"}");

        public Task SendDungeonHit(float damage)
        {
            var active = WorldBoss.Live ? (WorldBoss.Live.activeId ?? "") : "";
            var encounter = WorldBoss.Live ? (WorldBoss.Live.encounterId ?? "") : "";
            return SendEvt("dungeon:hit",
                "{\"instanceId\":\"" + Escape(DungeonInstanceId)
                + "\",\"damage\":" + damage
                + ",\"worldId\":\"" + Escape(worldId)
                + "\",\"activeId\":\"" + Escape(active)
                + "\",\"encounterId\":\"" + Escape(encounter) + "\"}");
        }

        public Task RequestRunStart(string kind)
        {
            if (string.IsNullOrEmpty(kind)) kind = "horde";
            return SendEvt("run:start",
                "{\"kind\":\"" + Escape(kind) + "\",\"worldId\":\"" + Escape(worldId) + "\"}");
        }

        /// <summary>Send a gateway event with a prebuilt JSON payload (world host protocol).</summary>
        public Task SendRaw(string evt, string dataJson) => Connected ? SendEvt(evt, dataJson) : Task.CompletedTask;

        async Task SendEvt(string evt, string dataJson)
        {
            if (!Connected) return;
            var json = "{\"evt\":\"" + evt + "\",\"data\":" + dataJson + "}";
            if (evt != "auth" && !_authed)
            {
                lock (_preAuth) { if (_preAuth.Count < MaxPreAuth) _preAuth.Add(json); }
                return;
            }
            await SendRawJson(json);
        }

        async Task FlushPreAuth()
        {
            string[] queued;
            lock (_preAuth) { queued = _preAuth.ToArray(); _preAuth.Clear(); }
            foreach (var json in queued)
            {
                if (!Connected) return;
                await SendRawJson(json);
            }
        }

        async Task SendRawJson(string json)
        {
#if UNITY_WEBGL && !UNITY_EDITOR
            ConcordWsSend(json);
            await Task.CompletedTask;
#else
            var buf = Encoding.UTF8.GetBytes(json);
            await _ws.SendAsync(new ArraySegment<byte>(buf), WebSocketMessageType.Text, true, _cts.Token);
#endif
        }

#if !(UNITY_WEBGL && !UNITY_EDITOR)
        async Task ReceiveLoop()
        {
            var buf = new byte[1 << 16];
            var msg = new System.IO.MemoryStream();
            var ws = _ws;
            try
            {
                while (ws != null && ws.State == WebSocketState.Open)
                {
                    var result = await ws.ReceiveAsync(new ArraySegment<byte>(buf), _cts.Token);
                    if (result.MessageType == WebSocketMessageType.Close) break;
                    // A message larger than the buffer arrives in pieces; parse
                    // only the whole thing (a full world:manifest can exceed 64 KB).
                    msg.Write(buf, 0, result.Count);
                    if (!result.EndOfMessage) continue;
                    var text = Encoding.UTF8.GetString(msg.GetBuffer(), 0, (int)msg.Length);
                    msg.SetLength(0);
                    TryParseEvt(text, out var evt);
                    try
                    {
                        HandleFrame(evt, text);
                        OnEvent?.Invoke(evt, text);
                    }
                    catch (Exception e) { Debug.LogWarning("[ConcordClient] handler for " + evt + ": " + e.Message); }
                }
            }
            catch (OperationCanceledException) { }
            catch (Exception e) { Debug.LogWarning("[ConcordClient] receive: " + e.Message); }
            if (ws == _ws) MarkDisconnected();
        }
#endif

        public static bool TryParseEvt(string json, out string evt)
        {
            evt = "";
            if (string.IsNullOrEmpty(json)) return false;
            const string key = "\"evt\":\"";
            var i = json.IndexOf(key, StringComparison.Ordinal);
            if (i < 0) return false;
            var start = i + key.Length;
            var end = json.IndexOf('"', start);
            if (end <= start) return false;
            evt = json.Substring(start, end - start);
            return true;
        }

        void ApplyParty(string json)
        {
            var n = JsonInt(json, "count", 0);
            if (n <= 0) n = JsonArrayCount(json, "members");
            if (n <= 0) n = 1;
            PartyCount = n;
            PartyLine = n <= 1 ? "PARTY  ·  you" : "PARTY  ·  " + n;
        }

        static bool JsonFlagFalse(string json, string key)
        {
            if (string.IsNullOrEmpty(json)) return true;
            var needle = "\"" + key + "\":";
            var i = json.IndexOf(needle, StringComparison.Ordinal);
            if (i < 0) return false;
            var rest = json.Substring(i + needle.Length).TrimStart();
            return rest.StartsWith("false", StringComparison.Ordinal);
        }

        static string JsonObjectSpan(string json, string key)
        {
            if (string.IsNullOrEmpty(json)) return "";
            var needle = "\"" + key + "\":{";
            var i = json.IndexOf(needle, StringComparison.Ordinal);
            if (i < 0) return "";
            var start = i + needle.Length - 1; // at the '{'
            var depth = 0;
            var inStr = false;
            for (var k = start; k < json.Length; k++)
            {
                var c = json[k];
                if (inStr)
                {
                    if (c == '\\') k++;
                    else if (c == '"') inStr = false;
                    continue;
                }
                if (c == '"') inStr = true;
                else if (c == '{') depth++;
                else if (c == '}')
                {
                    depth--;
                    if (depth == 0) return json.Substring(start, k - start + 1);
                }
            }
            return "";
        }

        static bool JsonFlagTrue(string json, string key)
        {
            if (string.IsNullOrEmpty(json)) return false;
            var needle = "\"" + key + "\":";
            var i = json.IndexOf(needle, StringComparison.Ordinal);
            if (i < 0) return false;
            var rest = json.Substring(i + needle.Length).TrimStart();
            return rest.StartsWith("true", StringComparison.Ordinal);
        }

        static string JsonString(string json, string key)
        {
            if (string.IsNullOrEmpty(json)) return "";
            var needle = "\"" + key + "\":\"";
            var i = json.IndexOf(needle, StringComparison.Ordinal);
            if (i < 0) return "";
            var start = i + needle.Length;
            var end = json.IndexOf('"', start);
            return end <= start ? "" : json.Substring(start, end - start);
        }

        static int JsonInt(string json, string key, int fallback)
        {
            var v = JsonFloat(json, key, fallback);
            return Mathf.RoundToInt(v);
        }

        static float JsonFloat(string json, string key, float fallback)
        {
            if (string.IsNullOrEmpty(json)) return fallback;
            var needle = "\"" + key + "\":";
            var i = json.IndexOf(needle, StringComparison.Ordinal);
            if (i < 0) return fallback;
            var rest = json.Substring(i + needle.Length).TrimStart();
            int n = 0;
            if (rest.Length > 0 && (rest[0] == '-' || rest[0] == '+')) n = 1;
            while (n < rest.Length && ((rest[n] >= '0' && rest[n] <= '9') || rest[n] == '.')) n++;
            if (n == 0 || (n == 1 && (rest[0] == '-' || rest[0] == '+'))) return fallback;
            if (float.TryParse(rest.Substring(0, n), System.Globalization.NumberStyles.Float,
                    System.Globalization.CultureInfo.InvariantCulture, out var v))
                return v;
            return fallback;
        }

        static string JsonNestedString(string json, string key)
        {
            var v = JsonString(json, key);
            return v;
        }

        static string JsonObject(string json, string key)
        {
            if (string.IsNullOrEmpty(json) || string.IsNullOrEmpty(key)) return "";
            var needle = "\"" + key + "\":";
            var i = json.IndexOf(needle, StringComparison.Ordinal);
            if (i < 0) return "";
            var start = json.IndexOf('{', i + needle.Length);
            if (start < 0) return "";
            int depth = 0;
            bool inStr = false;
            for (int p = start; p < json.Length; p++)
            {
                char c = json[p];
                if (c == '"' && (p == 0 || json[p - 1] != '\\')) inStr = !inStr;
                if (inStr) continue;
                if (c == '{') depth++;
                else if (c == '}')
                {
                    depth--;
                    if (depth == 0) return json.Substring(start, p - start + 1);
                }
            }
            return "";
        }

        static int JsonArrayCount(string json, string key)
        {
            if (string.IsNullOrEmpty(json)) return 0;
            var needle = "\"" + key + "\":";
            var i = json.IndexOf(needle, StringComparison.Ordinal);
            if (i < 0) return 0;
            var start = json.IndexOf('[', i + needle.Length);
            if (start < 0) return 0;
            int depth = 0, n = 0;
            bool inStr = false;
            for (int p = start; p < json.Length; p++)
            {
                char c = json[p];
                if (c == '"' && (p == 0 || json[p - 1] != '\\')) inStr = !inStr;
                if (inStr) continue;
                if (c == '[') depth++;
                else if (c == ']')
                {
                    depth--;
                    if (depth == 0) break;
                }
                else if (c == '{' && depth == 1) n++;
            }
            return n;
        }

        static void ForEachArrayObject(string json, string key, System.Action<string> each)
        {
            if (string.IsNullOrEmpty(json) || each == null) return;
            var needle = "\"" + key + "\":";
            var i = json.IndexOf(needle, StringComparison.Ordinal);
            if (i < 0) return;
            var start = json.IndexOf('[', i + needle.Length);
            if (start < 0) return;
            int depth = 0, objStart = -1;
            bool inStr = false;
            for (int p = start; p < json.Length; p++)
            {
                char c = json[p];
                if (c == '"' && (p == 0 || json[p - 1] != '\\')) inStr = !inStr;
                if (inStr) continue;
                if (c == '[') depth++;
                else if (c == ']')
                {
                    depth--;
                    if (depth == 0) break;
                }
                else if (c == '{' && depth == 1) objStart = p;
                else if (c == '}' && depth == 1 && objStart >= 0)
                {
                    each(json.Substring(objStart, p - objStart + 1));
                    objStart = -1;
                }
            }
        }

        static Vector3 JsonVec3(string json, string key)
        {
            if (string.IsNullOrEmpty(json)) return Vector3.zero;
            var needle = "\"" + key + "\":";
            var i = json.IndexOf(needle, StringComparison.Ordinal);
            if (i < 0) return Vector3.zero;
            var start = json.IndexOf('[', i + needle.Length);
            if (start < 0) return Vector3.zero;
            var end = json.IndexOf(']', start);
            if (end <= start) return Vector3.zero;
            var inner = json.Substring(start + 1, end - start - 1).Split(',');
            float x = 0, y = 0, z = 0;
            if (inner.Length > 0) float.TryParse(inner[0].Trim(), System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out x);
            if (inner.Length > 1) float.TryParse(inner[1].Trim(), System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out y);
            if (inner.Length > 2) float.TryParse(inner[2].Trim(), System.Globalization.NumberStyles.Float, System.Globalization.CultureInfo.InvariantCulture, out z);
            return new Vector3(x, y, z);
        }

        static string Escape(string s) => (s ?? "").Replace("\\", "\\\\").Replace("\"", "\\\"");

#if UNITY_WEBGL && !UNITY_EDITOR
        [DllImport("__Internal")] static extern void ConcordWsConnect(string url);
        [DllImport("__Internal")] static extern void ConcordWsSend(string msg);
        [DllImport("__Internal")] static extern void ConcordWsClose();
        [DllImport("__Internal")] static extern string ConcordReadConfig(string key);
#endif
    }

    /// <summary>
    /// Unity-ws proximity voice. Signalling + membership only — this client
    /// does not decode remote audio (no Unity.WebRTC). WebGL reports
    /// voice_unavailable for capture. Peer count is real.
    /// Lives here (not a standalone .cs) so the WebGL player compile, which
    /// only sees AssetDatabase-imported scripts, actually contains the type.
    /// </summary>
    public static class ProximityVoice
    {
        public const float CellM = 50f;
        public static int PeerCount;
        public static string VisitId = "";
        public static string Status = "voice_idle";
        static string _joined;

        public static string HudLine
        {
            get
            {
                if (string.IsNullOrEmpty(VisitId) && PeerCount <= 0) return "";
                return "voice " + PeerCount + " nearby · " + Status;
            }
        }

        public static string CellOf(Vector3 pos, string worldId)
        {
            int cx = Mathf.FloorToInt(pos.x / CellM);
            int cz = Mathf.FloorToInt(pos.z / CellM);
            var world = string.IsNullOrEmpty(worldId) ? "concordia-hub" : worldId;
            return "concordia:" + world + ":" + cx + ":" + cz;
        }

        public static void Tick(Vector3 pos, string worldId)
        {
            var client = ConcordClient.Live;
            if (client == null || !client.Connected)
            {
                Status = "no_gateway";
                return;
            }
            var visit = CellOf(pos, worldId);
            if (visit == _joined) return;
            if (!string.IsNullOrEmpty(_joined))
                client.VoiceLeave(_joined);
            _joined = visit;
            VisitId = visit;
            PeerCount = 0;
#if UNITY_WEBGL && !UNITY_EDITOR
            Status = "voice_unavailable";
#else
            Status = "signalling";
#endif
            client.VoiceJoin(visit);
        }

        public static void OnPeerList(int n)
        {
            PeerCount = Mathf.Max(0, n);
        }

        public static void OnPeerJoined()
        {
            PeerCount++;
        }

        public static void OnPeerLeft()
        {
            if (PeerCount > 0) PeerCount--;
        }

        public static void Reset()
        {
            PeerCount = 0;
            VisitId = "";
            Status = "voice_idle";
            _joined = null;
        }
    }

    /// <summary>
    /// Port of concord-frontend/lib/concordia/adaptive-score.ts scoreDirectivesFor.
    /// Same numbers. Drives the existing DressAudio sources — not a second SM.
    /// </summary>
    public static class AdaptiveScore
    {
        public struct Dir
        {
            public string action, mode;
            public float intensity, holdMs;
        }

        static float _combat;
        static float _modeUntil;
        static string _mode = "neutral";
        static readonly Dictionary<string, float> _vol0 = new Dictionary<string, float>();

        public static Dir[] For(string eventName, string outcome = "")
        {
            switch (eventName)
            {
                case "faction:war-declared":
                    return new[] { Intensity(0.85f), Mode("minor", 12000f) };
                case "world:crisis":
                    return new[] { Intensity(0.7f), Mode("minor", 15000f) };
                case "refusal:compound-threshold":
                    return new[] { Mode("minor", 20000f) };
                case "world:crisis-resolved":
                case "faction:alliance-formed":
                    return new[] { Intensity(0f), Mode("major", 8000f) };
                case "kingdom:founded":
                    return new[] { Mode("major", 6000f) };
                case "kingdom:fallen":
                    return new[] { Mode("minor", 10000f) };
                case "npc:scheme-resolved":
                    {
                        var o = outcome ?? "";
                        var foiled = o == "exposed" || o == "abandoned" || o == "failed";
                        return new[] { Mode(foiled ? "major" : "minor", 3500f) };
                    }
                default:
                    return Array.Empty<Dir>();
            }
        }

        static Dir Intensity(float v) => new Dir { action = "setMusicCombatIntensity", intensity = v };
        static Dir Mode(string m, float hold) => new Dir { action = "setMusicMode", mode = m, holdMs = hold };

        public static void Apply(string eventName, string outcome = "")
        {
            var ds = For(eventName, outcome);
            foreach (var d in ds)
            {
                if (d.action == "setMusicCombatIntensity") _combat = d.intensity;
                if (d.action == "setMusicMode")
                {
                    _mode = d.mode;
                    _modeUntil = Time.unscaledTime + d.holdMs / 1000f;
                }
            }
            Mix();
        }

        public static void Tick()
        {
            if (_mode == "neutral" && _combat <= 0.01f) return;
            if (_mode != "neutral" && Time.unscaledTime > _modeUntil)
                _mode = "neutral";
            if (_mode == "neutral")
                _combat = Mathf.MoveTowards(_combat, 0f, Time.unscaledDeltaTime * 0.35f);
            Mix();
        }

        static void Mix()
        {
            var srcs = UnityEngine.Object.FindObjectsByType<AudioSource>(FindObjectsInactive.Exclude);
            foreach (var s in srcs)
            {
                if (!s) continue;
                var n = s.gameObject.name ?? "";
                bool eth = n.IndexOf("Ethereal", StringComparison.OrdinalIgnoreCase) >= 0;
                bool sus = n.IndexOf("Suspenseful", StringComparison.OrdinalIgnoreCase) >= 0;
                bool act = n.IndexOf("Action", StringComparison.OrdinalIgnoreCase) >= 0;
                if (!eth && !sus && !act) continue;
                if (!_vol0.ContainsKey(n)) _vol0[n] = s.volume;
                float v0 = _vol0[n];
                float vol = v0;
                float pitch = 1f;
                if (_mode == "minor")
                {
                    pitch = 0.94f;
                    if (eth) vol = v0 * 0.45f;
                    if (sus) vol = Mathf.Max(v0, 0.55f);
                    if (act) vol = Mathf.Lerp(v0, 0.7f, _combat);
                }
                else if (_mode == "major")
                {
                    pitch = 1.04f;
                    if (eth) vol = Mathf.Max(v0, 0.5f);
                    if (sus) vol = v0 * 0.4f;
                }
                if (_combat > 0.01f && (sus || act))
                    vol = Mathf.Lerp(vol, Mathf.Max(vol, _combat), 0.8f);
                s.volume = Mathf.Clamp01(vol);
                s.pitch = pitch;
            }
        }
    }
}
