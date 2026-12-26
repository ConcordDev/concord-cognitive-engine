using System.Collections.Generic;
using UnityEngine;
#if UNITY_EDITOR
using UnityEditor;
#endif

namespace Concordia
{
    /// <summary>
    /// Diegetic HUD. Inter, letterbox, thin bars. Arrival title is a film card.
    /// Modes (explore / combat / social / scheme) never stack. Canon voice
    /// lives on first-visit cards and toasts, not a permanent text wall.
    /// </summary>
    public class ConcordiaHUD : MonoBehaviour
    {
        public enum HudMode { Explore, Combat, Social, Scheme }

        public ConcordiaPlayer player;
        public static bool DebugHud;
        GUIStyle _title, _small, _center, _prompt, _card, _cardSub, _btn, _log;
        GUIStyle _systemTitle, _systemSmall, _systemFact, _systemMuted;
        Texture2D _white, _ring, _hudSkin;
        static float _announceT;
        static string _announceTitle, _announceLine;
        static bool _taughtFlower, _taughtSteel;
        static readonly Queue<Card> _cards = new Queue<Card>();
        static bool _liveFilm;
        static float _liveDur = 4.6f;
        static string _lastFeed;
        static string _seenToast;
        Font _font;
        HudMode _mode = HudMode.Explore;
        int _menuTab;
        static readonly string[] _menuTabs = { "KIT", "SETTINGS", "CONTROLS" };
        float _hurtT;
        float _nextQuestTrack;
        bool _relockCursorWhenFree;
        float _lastHp = -1f;
        public static WorldGate Bearing;

        struct Card
        {
            public string title, line;
            public float duration;
            public bool film;
        }

        public static void Announce(string title, string line)
        {
            Enqueue(title, line, 4.6f, true);
        }

        void Awake()
        {
            if (!player) player = GetComponentInParent<ConcordiaPlayer>();
            // Integration panels (vendor/storefront) exist only flag-on.
            Concordia.Aura.ConcordiaAuraComposition.EnsurePanels(gameObject);
        }

        static void Enqueue(string title, string line, float duration, bool film)
        {
            if (string.IsNullOrEmpty(title) && string.IsNullOrEmpty(line)) return;
            if (_cards.Count >= 5) _cards.Dequeue();
            _cards.Enqueue(new Card { title = title ?? "", line = line ?? "", duration = duration, film = film });
        }

        void Ensure()
        {
            if (_title != null) return;
            _white = Texture2D.whiteTexture;
            _ring = Disc(64);
            _font = BuildAssets.Load<Font>("Assets/SourceFiles/Fonts/Inter-Variable.ttf");
            if (!_font) _font = Resources.GetBuiltinResource<Font>("LegacyRuntime.ttf");
            _hudSkin = CxDress.Hud(player && Canon.SteelLive(player.world, player.transform.position), "health");

            _title = Sty(18, FontStyle.Bold, TextAnchor.UpperLeft, new Color(1f, 0.93f, 0.78f));
            _small = Sty(12, FontStyle.Normal, TextAnchor.UpperLeft, new Color(0.86f, 0.78f, 0.62f, 0.92f));
            _center = Sty(13, FontStyle.Bold, TextAnchor.MiddleCenter, new Color(0.95f, 0.88f, 0.7f));
            _prompt = Sty(16, FontStyle.Bold, TextAnchor.MiddleCenter, new Color(1f, 0.96f, 0.86f));
            _card = Sty(42, FontStyle.Bold, TextAnchor.MiddleCenter, Color.white);
            _cardSub = Sty(16, FontStyle.Normal, TextAnchor.MiddleCenter, new Color(0.92f, 0.82f, 0.62f));
            _log = Sty(13, FontStyle.Normal, TextAnchor.UpperLeft, new Color(0.94f, 0.88f, 0.74f));
            _systemTitle = Sty(20, FontStyle.Bold, TextAnchor.UpperLeft, new Color(0.86f, 0.96f, 1f));
            _systemSmall = Sty(12, FontStyle.Normal, TextAnchor.UpperLeft, new Color(0.72f, 0.86f, 0.92f));
            _systemFact = Sty(13, FontStyle.Normal, TextAnchor.UpperLeft, new Color(0.92f, 0.96f, 0.96f));
            _systemMuted = Sty(11, FontStyle.Italic, TextAnchor.UpperLeft, new Color(0.58f, 0.72f, 0.78f));
            _btn = new GUIStyle(GUI.skin.button)
            {
                fontSize = 13,
                fontStyle = FontStyle.Bold,
                alignment = TextAnchor.MiddleCenter,
                wordWrap = true
            };
            if (_font) _btn.font = _font;
            _btn.normal.textColor = new Color(1f, 0.93f, 0.78f);
        }

        GUIStyle Sty(int size, FontStyle fs, TextAnchor a, Color c)
        {
            var s = new GUIStyle(GUI.skin.label) { fontSize = size, fontStyle = fs, alignment = a, wordWrap = true };
            if (_font) s.font = _font;
            s.normal.textColor = c;
            s.richText = true;
            return s;
        }

        void Update()
        {
            if (_relockCursorWhenFree && player && !player.Busy)
            {
                var sp = GetComponent<Aura.ConcordiaSystemPanel>();
                if (sp == null || !sp.Visible)
                {
                    Cursor.lockState = CursorLockMode.Locked;
                    Cursor.visible = false;
                }
                _relockCursorWhenFree = false;
            }
            if (Input.GetKeyDown(KeyCode.F8)) DebugHud = !DebugHud;
            if (DebugHud && Input.GetKeyDown(KeyCode.F9)) AgentAvatar.KitchenBind();
            if (Input.GetKeyDown(KeyCode.F1))
            {
                WorldAaa.DebugDump = !WorldAaa.DebugDump;
                DebugHud = WorldAaa.DebugDump;
                PlayerPrefs.SetInt("concordia-p0-no-debug", DebugHud ? 0 : 1);
            }
            // Pass 3 reachability: F10 toggles the generic system panel
            // in game. Master flag off = key does nothing, legacy input
            // unchanged; panel component is ensured at toggle time so a
            // flag that turned on at hello still gets its panel.
            if (Aura.ConcordiaSystemClient.MasterOn
                && Input.GetKeyDown(KeyCode.F10))
            {
                Concordia.Aura.ConcordiaAuraComposition.EnsurePanels(gameObject);
                var sysPanel = GetComponent<Aura.ConcordiaSystemPanel>();
                if (sysPanel != null)
                {
                    sysPanel.Visible = !sysPanel.Visible;
                    if (sysPanel.Visible)
                    {
                        Cursor.lockState = CursorLockMode.None;
                        Cursor.visible = true;
                    }
                    else if (player && !player.Busy)
                    {
                        Cursor.lockState = CursorLockMode.Locked;
                        Cursor.visible = false;
                        _relockCursorWhenFree = false;
                    }
                    // Pass 4: closing while Busy (talk/menu/skill owns
                    // the free cursor) must not strand it free forever;
                    // relock on the first Update where player is free.
                    else if (player && player.Busy)
                        _relockCursorWhenFree = true;
                }
            }
            // Pass 3: quest tracker update path — real active quest +
            // real player position, throttled, master-flag gated.
            if (Aura.ConcordiaSystemClient.MasterOn && player
                && QuestLog.Active.Count > 0 && Time.time >= _nextQuestTrack)
            {
                _nextQuestTrack = Time.time + 5f;
                var active = QuestLog.Active[0];
                if (active?.quest != null)
                    _ = Aura.ConcordiaSystemConsumers.TrackQuest(
                        active.TrackerEntryJson(),
                        player.transform.position);
            }
            TickHurt();
            TickQueue();
            DrainFeed();
            DrainToast();
            GateBearing();
            TeachRegime();
        }

        void TickHurt()
        {
            if (!player) return;
            if (_lastHp < 0f) _lastHp = player.hp;
            if (player.hp < _lastHp - 0.5f) _hurtT = 2.8f;
            _lastHp = player.hp;
            if (_hurtT > 0f) _hurtT -= Time.unscaledDeltaTime;
        }

        void TickQueue()
        {
            if (_announceT > 0f)
            {
                _announceT -= Time.unscaledDeltaTime;
                return;
            }
            _announceTitle = null;
            _announceLine = null;
            _liveFilm = false;
            if (_cards.Count == 0) return;
            var card = _cards.Dequeue();
            _announceTitle = card.title;
            _announceLine = card.line;
            _liveFilm = card.film;
            _liveDur = card.duration > 0.2f ? card.duration : 2.6f;
            _announceT = _liveDur;
        }

        void DrainFeed()
        {
            if (DebugHud || WorldClock.FeedCount <= 0) return;
            var beat = WorldClock.FeedAt(0);
            if (string.IsNullOrEmpty(beat.line) || beat.line == _lastFeed) return;
            _lastFeed = beat.line;
            Enqueue(beat.channel ?? "", beat.line, 3.2f, false);
        }

        void DrainToast()
        {
            if (!player || string.IsNullOrEmpty(player.toast))
            {
                _seenToast = null;
                return;
            }
            if (player.toast == _seenToast) return;
            _seenToast = player.toast;
            Enqueue("", player.toast, 2.6f, false);
        }

        bool QuietExplore => _mode == HudMode.Explore && _hurtT <= 0f && !DebugHud;

        bool FocusHeld()
        {
            return player && !player.talkOpen && !player.menuOpen && !player.skillOpen
                && Input.GetKey(KeyCode.C);
        }

        void GateBearing()
        {
            Bearing = null;
            if (!player || player.world != WorldId.Hub || !player.cam) return;
            var fwd = player.cam.PlanarForward;
            float best = 0.78f;
            foreach (var g in FindObjectsByType<WorldGate>(FindObjectsInactive.Exclude))
            {
                if (!g) continue;
                var to = g.transform.position - player.transform.position;
                to.y = 0f;
                if (to.sqrMagnitude < 4f) continue;
                float dot = Vector3.Dot(fwd.normalized, to.normalized);
                if (dot > best) { best = dot; Bearing = g; }
            }
        }

        void TeachRegime()
        {
            if (!player || _announceT > 0f || _cards.Count > 0) return;
            var live = Canon.SteelLive(player.world, player.transform.position);
            if (!live && !_taughtFlower)
            {
                _taughtFlower = true;
                Announce("Flower Law", "Blades do not fully kill in the Court.");
            }
            else if (live && !_taughtSteel)
            {
                _taughtSteel = true;
                Announce("Live steel", "Wounds hold. The Court no longer covers you.");
            }
        }

        HudMode ResolveMode()
        {
            if (player.talkOpen) return HudMode.Social;
            if (HasFoe() || !string.IsNullOrEmpty(Hostile.TelegraphKind)) return HudMode.Combat;
            if (Plots.Nearby != null && !player.menuOpen && !player.skillOpen) return HudMode.Scheme;
            return HudMode.Explore;
        }

        void OnGUI()
        {
            if (!player || CharacterCreator.IsOpen) return;
            Ensure();
            float w = Screen.width, h = Screen.height;
            _mode = ResolveMode();
            Compass(w);
            Vitals();
            PartyStrip();
            if (_mode == HudMode.Combat) TargetBar(w);
            if (_mode != HudMode.Social) Rings(w);
            if (_mode != HudMode.Scheme) Prompt(w, h);
            Toast(w);
            Arrival(w, h);
            FocusScan(w, h);
            if (player.talkOpen) TalkPanel(w, h);
            if (player.menuOpen) KitMenu(w, h);
            if (DebugHud)
            {
                ConsequenceFeed(w, h);
                if (!player.Busy) Minimap(h);
            }
            if (player.skillOpen) SkillSheet(w, h);
            if (_mode == HudMode.Scheme && !(_liveFilm && _announceT > 0f)) PlotBar(w, h);
            Hints(w, h);
            AutosaveIndicator(w, h);
            ConnectionIndicator(w, h);
            SystemConsumerLines(w, h);
        }

        // Pass 3: vendor/storefront/quest/combat/rest/player model
        // lines rendered in HUD, master-flag gated (flag-off draws
        // nothing, legacy HUD byte-identical). Static text only —
        // reduced-motion safe; refusal/offline lines render verbatim.
        void SystemConsumerLines(float w, float h)
        {
            if (!Aura.ConcordiaSystemClient.MasterOn) return;
            var lines = new[]
            {
                Aura.ConcordiaSystemConsumers.VendorLine,
                Aura.ConcordiaSystemConsumers.StorefrontLine,
                Aura.ConcordiaSystemConsumers.QuestLine,
                Aura.ConcordiaSystemConsumers.CombatLine,
                Aura.ConcordiaSystemConsumers.RestLine,
                Aura.ConcordiaSystemConsumers.PlayerLine,
            };
            float bw = Mathf.Min(560f, w - 24f);
            float bh = lines.Length * 16f + 10f;
            float x = 12f, y = h - bh - 44f;
            GUI.color = new Color(0f, 0f, 0f, 0.45f);
            GUI.DrawTexture(new Rect(x, y, bw, bh), _white);
            GUI.color = Color.white;
            for (int i = 0; i < lines.Length; i++)
                GUI.Label(new Rect(x + 8f, y + 5f + i * 16f, bw - 16f, 16f),
                    lines[i], _small);
        }

        bool _everConnected;

        // MU-M01: connection status, behind cf.mmo.hud (default off =
        // draws nothing). State derives from ConcordClient's real
        // socket/hello state; no latency figure is invented.
        void ConnectionIndicator(float w, float h)
        {
            if (!Aura.ConnectionHud.Enabled) return;
            var c = ConcordClient.Live;
            bool ready = c != null && c.Ready;
            if (ready) _everConnected = true;
            // Pass 2: connection + last system outcome in one line.
            string text = Aura.ConcordiaSystemConsumers.ConnectionLine;
            GUI.Label(new Rect(12f, h - 34f, 320f, 24f), text);
        }

        // P0-25: autosave indicator. Static text under reduced
        // motion; gentle alpha pulse only while saving otherwise.
        void AutosaveIndicator(float w, float h)
        {
            string text = Autosave.IndicatorText;
            if (string.IsNullOrEmpty(text)) return;
            float alpha = Autosave.ShouldPulse
                ? 0.55f + 0.45f * Mathf.Sin(Time.realtimeSinceStartup * 4f)
                : 1f;
            var prev = GUI.color;
            GUI.color = new Color(1f, 1f, 1f, alpha);
            GUI.Label(new Rect(w - 150f, h - 34f, 140f, 24f), text);
            GUI.color = prev;
        }

        void Hints(float w, float h)
        {
            bool holdTab = Input.GetKey(KeyCode.Tab);
            if (!DebugHud && !holdTab) return;
            if (player.talkOpen || player.menuOpen || player.skillOpen) return;
            if (holdTab) SystemPanel(w, h);
            var line = _mode == HudMode.Combat
                ? "LMB  swing   ·   X  dodge   ·   Space  jump · hold Space on a wall to climb"
                : _mode == HudMode.Scheme
                    ? "Expose  ·  Abet  ·  Ignore   ·   Tab  holds this"
                    : "E  use   ·   hold C  look   ·   I  kit   ·   Space on a wall climbs";
            GUI.color = new Color(0.92f, 0.84f, 0.66f, 0.88f);
            GUI.Label(new Rect(18, h - 22, w - 36, 20), line, _small);
            GUI.color = Color.white;
        }

        void Vitals()
        {
            var world = Canon.Get(player.world);
            var live = Canon.SteelLive(player.world, player.transform.position);
            var city = CityAtlas.Nearest(player.world, player.transform.position, 18f);
            var body = LivingBody.Hero;
            var need = body ? body.NeedLine : null;
            DrawRegime(32, 34, live);
            bool quiet = QuietExplore && !FocusHeld();
            if (quiet)
            {
                float qy = 34f;
                if (!string.IsNullOrEmpty(need))
                {
                    GUI.color = new Color(0.92f, 0.78f, 0.55f, 0.95f);
                    GUI.Label(new Rect(54, qy, 230, 14), need, _small);
                    GUI.color = Color.white;
                    qy = 48f;
                }
                if (!string.IsNullOrEmpty(RoadWorld.NearLine))
                {
                    GUI.color = new Color(0.86f, 0.78f, 0.62f, 0.95f);
                    GUI.Label(new Rect(54, qy, 360, 14), RoadWorld.NearLine, _small);
                    GUI.color = Color.white;
                }
                return;
            }
            float extra = !string.IsNullOrEmpty(need) ? 16 : 0;
            if (!string.IsNullOrEmpty(RoadWorld.NearLine) && !DebugHud) extra += 16;
            float vh = DebugHud ? 140 : (city != null ? 52 : 36) + extra;
            if (_hudSkin)
            {
                GUI.color = Color.white;
                GUI.DrawTexture(new Rect(18, 22, 276, vh + 12), _hudSkin, ScaleMode.StretchToFill);
            }
            else
            {
                GUI.color = new Color(0f, 0f, 0f, 0.4f);
                GUI.DrawTexture(new Rect(22, 28, 268, vh), _white);
            }
            GUI.color = Color.white;
            DrawRegime(32, 34, live);
            GUI.Label(new Rect(54, 32, 230, 22), world.title, _title);
            float ny = 50;
            if (city != null)
            {
                GUI.Label(new Rect(54, 48, 230, 14), city.name + (city.status == "abandoned" ? "  ·  ruins remain" : ""), _small);
                ny = 62;
            }
            if (!string.IsNullOrEmpty(need))
            {
                GUI.color = new Color(0.92f, 0.78f, 0.55f, 0.95f);
                GUI.Label(new Rect(54, ny, 230, 14), need, _small);
                GUI.color = Color.white;
                ny += 16;
            }
            if (!DebugHud && !string.IsNullOrEmpty(RoadWorld.NearLine))
            {
                GUI.color = new Color(0.86f, 0.78f, 0.62f, 0.95f);
                GUI.Label(new Rect(54, ny, 230, 14), RoadWorld.NearLine, _small);
                GUI.color = Color.white;
            }

            // A-32: server skill progress; hidden until the first skill:progress.
            var progress = ServerProgress.Line;
            if (!DebugHud && !string.IsNullOrEmpty(progress))
            {
                GUI.color = new Color(0.86f, 0.78f, 0.62f, 0.95f);
                GUI.Label(new Rect(54, ny + 16, 260, 14), progress, _small);
                GUI.color = Color.white;
            }

            if (!DebugHud) return;
            GUI.Label(new Rect(32, 70 + extra, 250, 16),
                (live ? "LIVE STEEL" : "FLOWER-LAW")
                + (string.IsNullOrEmpty(player.kitWeapon) ? "" : "  ·  " + KitBag.PrettyWeapon(player.kitWeapon))
                + "  ·  " + SkillLattice.HudLine(), _small);
            GUI.Label(new Rect(32, 86 + extra, 250, 16), WorldClock.HudClock()
                + (string.IsNullOrEmpty(ConcordClient.HudLine) ? "" : "  ·  " + ConcordClient.HudLine)
                + (string.IsNullOrEmpty(ConcordClient.AuraCompositionLine) ? "" : "  ·  " + ConcordClient.AuraCompositionLine)
                + (Aura.ConcordiaSystemClient.MasterOn
                    ? "  ·  " + Aura.ConcordiaSystemConsumers.SystemLine : ""), _small);
            GUI.Label(new Rect(32, 102 + extra, 250, 16),
                player.LandLine, _small);
            var field = WorldField.HudLine(player.world, player.transform.position);
            GUI.Label(new Rect(32, 118 + extra, 250, 16),
                !string.IsNullOrEmpty(field) ? field
                : !string.IsNullOrEmpty(WorldClock.NearbyAct) ? WorldClock.NearbyAct
                : HubObjectives.Line(), _small);
        }

        void DrawRegime(float x, float y, bool liveSteel)
        {
            if (liveSteel)
            {
                GUI.color = new Color(0.82f, 0.22f, 0.18f, 0.95f);
                GUI.DrawTexture(new Rect(x + 6, y, 3, 16), _white);
                GUI.DrawTexture(new Rect(x + 2, y + 2, 11, 3), _white);
            }
            else
            {
                GUI.color = new Color(0.92f, 0.55f, 0.72f, 0.95f);
                if (_ring)
                {
                    GUI.DrawTexture(new Rect(x + 4, y, 8, 8), _ring);
                    GUI.DrawTexture(new Rect(x, y + 6, 8, 8), _ring);
                    GUI.DrawTexture(new Rect(x + 8, y + 6, 8, 8), _ring);
                }
            }
            GUI.color = Color.white;
        }

        static string TwoBStatus()
        {
            var c = ConcordClient.Live;
            if (c != null && c.Connected) return "live";
            var why = string.IsNullOrEmpty(ConcordClient.LastReason) ? "no_gateway" : ConcordClient.LastReason;
            return why;
        }

        void TalkPanel(float w, float h)
        {
            float pw = 640f, ph = 308f;
            float x = (w - pw) * 0.5f, y = h - ph - 36f;
            GUI.color = new Color(0.04f, 0.03f, 0.02f, 0.88f);
            GUI.DrawTexture(new Rect(x, y, pw, ph), _white);
            GUI.color = Color.white;
            var who = player.talkNpc != null && player.talkNpc.def != null ? player.talkNpc.def.name : "Someone";
            GUI.Label(new Rect(x + 16, y + 10, pw - 32, 22), who + "  ·  2B " + TwoBStatus(), _title);
            var log = player.talkLog.Count == 0 ? "" : string.Join("\n", player.talkLog);
            GUI.Label(new Rect(x + 16, y + 36, pw - 32, 140), log, _log);
            GUI.SetNextControlName("TalkDraft");
            player.talkDraft = GUI.TextField(new Rect(x + 16, y + 186, pw - 140, 28), player.talkDraft ?? "", 240);
            if (player.focusTalk)
            {
                GUI.FocusControl("TalkDraft");
                player.focusTalk = false;
            }
            if (GUI.Button(new Rect(x + pw - 116, y + 186, 100, 28), "Send", _btn))
                player.SubmitTalk();
            var aff = Bonds.Get(Bonds.Key(player.talkNpc));
            DrawBar(x + 16, y + 220, 220, 8, aff, new Color(0.92f, 0.42f, 0.55f));
            GUI.Label(new Rect(x + 244, y + 214, 160, 18), "affinity " + Mathf.RoundToInt(aff * 100f) + "%", _small);
            if (KitBag.HasLoot())
            {
                if (GUI.Button(new Rect(x + pw - 116, y + 216, 100, 24), "Give", _btn))
                    player.AppendTalk(Bonds.Give(player.talkNpc));
            }
            else
                GUI.Label(new Rect(x + pw - 200, y + 214, 184, 18), "no gift in kit", _small);
            var lev = LeverageHint();
            if (!string.IsNullOrEmpty(lev))
                GUI.Label(new Rect(x + 16, y + 238, pw - 32, 32), lev, _small);
            var talkLineage = WorldMemory.LineageLine(player.world);
            if (!string.IsNullOrEmpty(talkLineage))
                GUI.Label(new Rect(x + 16, y + 270, pw - 32, 18), talkLineage, _small);
        }

        string LeverageHint()
        {
            if (player.talkNpc == null) return "";
            var key = Bonds.Key(player.talkNpc);
            var p = WorldBook.FindPerson(player.world, key);
            if (p == null && player.talkNpc.def != null)
            {
                p = WorldBook.FindPerson(player.world, player.talkNpc.def.id);
                if (p == null) p = WorldBook.FindPerson(player.world, player.talkNpc.def.name);
            }
            var lev = WorldBook.LeverageLine(p);
            if (string.IsNullOrEmpty(lev)) return "";
            var aff = Bonds.Get(key);
            if (aff < 0.22f) return "They carry leverage. Talk or give until they open it.";
            return "Leverage: " + lev;
        }

        void KitMenu(float w, float h)
        {
            float pw = 860f, ph = 420f;
            float x = (w - pw) * 0.5f, y = (h - ph) * 0.5f - 10f;
            GUI.color = new Color(0.04f, 0.03f, 0.02f, 0.9f);
            GUI.DrawTexture(new Rect(x, y, pw, ph), _white);
            GUI.color = Color.white;
            GUI.Label(new Rect(x + 18, y + 12, pw - 320, 24), "KIT  ·  inventory  ·  weapons", _title);

            // L3 tab strip (B-07), gated on cf.ui.settingsTabs (P0-11): with the
            // flag off the strip and its tabs never render and the menu below is
            // exactly the pre-L3 KIT menu — flag off = HUD unchanged (row 920).
            if (ConcordiaFlags.Get("cf.ui.settingsTabs", false))
            {
                // Tab strip rides the title row so the inventory columns keep their coordinates.
                float tabW = 120f, tabGap = 6f;
                float tabX = x + pw - 18f - (_menuTabs.Length * (tabW + tabGap) - tabGap);
                for (int i = 0; i < _menuTabs.Length; i++)
                {
                    var tabLabel = (_menuTab == i ? "▸ " : "  ") + _menuTabs[i];
                    if (GUI.Button(new Rect(tabX, y + 12, tabW, 22f), tabLabel, _btn)) _menuTab = i;
                    tabX += tabW + tabGap;
                }

                if (_menuTab == 1)
                {
                    SettingsTab(x, y, pw, ph);
                    return;
                }

                if (_menuTab == 2)
                {
                    ControlsTab(x, y, pw, ph);
                    return;
                }
            }

            float col = (pw - 48f) / 2f;
            DrawInvCol(x + 16, y + 44, col, "Carry", false);
            DrawInvCol(x + 32 + col, y + 44, col, "Weapons", true);
            GUI.Label(new Rect(x + 18, y + ph - 48, pw - 36, 18),
                SkillLattice.FromKernel
                    ? "K  opens the " + SkillLattice.CatalogCount + "-skill lattice  ·  " + SkillLattice.HudLine()
                    : "K  opens the lattice. Skills stay empty until Concord answers.", _small);
            GUI.Label(new Rect(x + 18, y + ph - 28, pw - 36, 18), QuestLog.HudBlock(), _small);
        }

        /// <summary>
        /// Controls tab (B-07). Every row is generated from the live action map, so it shows the
        /// key the player will actually press — including any remap saved in PlayerPrefs.
        /// </summary>
        void ControlsTab(float x, float y, float pw, float ph)
        {
            float cx = x + 20f, cy = y + 50f;
            const float labelW = 96f, bindW = 150f, btnW = 78f;
            float colW = (pw - 40f - 16f) * 0.5f;
            int half = Mathf.CeilToInt(ConcordiaInput.Panel.Length * 0.5f);

            GUI.Label(new Rect(cx, cy - 24f, pw - 40f, 18f),
                ConcordiaInput.Rebinding
                    ? "Press a key for " + ConcordiaInput.RebindingAction + "  ·  Esc cancels"
                    : "Bindings read straight from the action map. Click change, then press a key.",
                _small);

            for (int i = 0; i < ConcordiaInput.Panel.Length; i++)
            {
                int col = i < half ? 0 : 1;
                int row = i < half ? i : i - half;
                float rx = cx + col * (colW + 16f);
                float ry = cy + 6f + row * 30f;

                string action = ConcordiaInput.Panel[i];
                GUI.Label(new Rect(rx, ry, labelW, 22f), LabelFor(action), _small);
                GUI.Label(new Rect(rx + labelW, ry, bindW, 22f), ConcordiaInput.BindingLine(action), _small);

                string btn = ConcordiaInput.RebindingAction == action ? "press…" : "change";
                if (GUI.Button(new Rect(rx + labelW + bindW + 8f, ry, btnW, 22f), btn, _btn) &&
                    !ConcordiaInput.Rebinding)
                {
                    ConcordiaInput.StartRebind(action);
                }
            }

            if (GUI.Button(new Rect(cx, y + ph - 44f, 150f, 24f), "reset to defaults", _btn))
            {
                ConcordiaInput.ResetOverrides();
            }

            GUI.Label(new Rect(cx + 162f, y + ph - 44f, pw - 250f, 24f),
                ConcordiaInput.HasOverrides ? "custom binds active  ·  saved to this machine" : "shipped binds",
                _small);
        }

        /// <summary>Readable row label for an action name.</summary>
        static string LabelFor(string action)
        {
            switch (action)
            {
                case "slot1": return "Slot 1";
                case "slot2": return "Slot 2";
                case "slot3": return "Slot 3";
                case "groupPrev": return "Group ◂";
                case "groupNext": return "Group ▸";
                case "cycleKit": return "Cycle kit";
                default:
                    return char.ToUpperInvariant(action[0]) + action.Substring(1);
            }
        }

        /// <summary>
        /// Settings tab of the I-menu. Everything here comes from <see cref="ConcordiaSettings"/>
        /// and persists to PlayerPrefs the moment it changes.
        /// </summary>
        void SettingsTab(float x, float y, float pw, float ph)
        {
            float cx = x + 20f;
            float cy = y + 46f;
            const float labelW = 250f;
            float ctrlX = cx + labelW;
            float ctrlW = pw - labelW - 140f;

            GUI.Label(new Rect(cx, cy, pw - 40f, 18f), "Accessibility and feel. Saved to this machine.", _small);
            cy += 30f;

            bool reduced = GUI.Toggle(new Rect(cx, cy, labelW - 8f, 22f), ConcordiaSettings.ReducedMotion, "Reduced motion");
            if (reduced != ConcordiaSettings.ReducedMotion) ConcordiaSettings.ReducedMotion = reduced;
            GUI.Label(new Rect(ctrlX, cy, ctrlW, 22f), reduced ? "on  ·  shakes, flashes and pulses are damped" : "off  ·  full motion", _small);
            cy += 32f;

            GUI.Label(new Rect(cx, cy, labelW - 8f, 22f), "Camera shake", _small);
            float shake = GUI.HorizontalSlider(new Rect(ctrlX, cy + 7f, ctrlW, 18f),
                ConcordiaSettings.CameraShake, ConcordiaSettings.CameraShakeMin, ConcordiaSettings.CameraShakeMax);
            if (!Mathf.Approximately(shake, ConcordiaSettings.CameraShake)) ConcordiaSettings.CameraShake = shake;
            GUI.Label(new Rect(ctrlX + ctrlW + 10f, cy, 74f, 22f),
                Mathf.RoundToInt(ConcordiaSettings.CameraShake * 100f) + "%", _small);
            cy += 32f;

            bool numbers = GUI.Toggle(new Rect(cx, cy, labelW - 8f, 22f), ConcordiaSettings.DamageNumbers, "Damage numbers");
            if (numbers != ConcordiaSettings.DamageNumbers) ConcordiaSettings.DamageNumbers = numbers;
            GUI.Label(new Rect(ctrlX, cy, ctrlW, 22f), numbers ? "on  ·  strikes print their damage" : "off  ·  no floating numbers", _small);
            cy += 32f;

            GUI.Label(new Rect(cx, cy, labelW - 8f, 22f), "Subtitle scale", _small);
            float subs = GUI.HorizontalSlider(new Rect(ctrlX, cy + 7f, ctrlW, 18f),
                ConcordiaSettings.SubtitleScale, ConcordiaSettings.SubtitleScaleMin, ConcordiaSettings.SubtitleScaleMax);
            if (!Mathf.Approximately(subs, ConcordiaSettings.SubtitleScale)) ConcordiaSettings.SubtitleScale = subs;
            GUI.Label(new Rect(ctrlX + ctrlW + 10f, cy, 74f, 22f), "x" + ConcordiaSettings.SubtitleScale.ToString("F2"), _small);
            cy += 32f;

            bool connect = GUI.Toggle(new Rect(cx, cy, labelW - 8f, 22f), ConcordiaSettings.ConnectInLeanPlay, "Connect in LeanPlay");
            if (connect != ConcordiaSettings.ConnectInLeanPlay) ConcordiaSettings.ConnectInLeanPlay = connect;
            GUI.Label(new Rect(ctrlX, cy, ctrlW, 22f), connect ? "on  ·  gateway opens once the boot settles" : "off  ·  stays offline", _small);
            cy += 32f;

            GUI.Label(new Rect(cx, cy, labelW - 8f, 22f), "Mouse sensitivity", _small);
            float sens = GUI.HorizontalSlider(new Rect(ctrlX, cy + 7f, ctrlW, 18f),
                ConcordiaSettings.MouseSensitivity, ConcordiaSettings.MouseSensitivityMin, ConcordiaSettings.MouseSensitivityMax);
            if (!Mathf.Approximately(sens, ConcordiaSettings.MouseSensitivity)) ConcordiaSettings.MouseSensitivity = sens;
            GUI.Label(new Rect(ctrlX + ctrlW + 10f, cy, 74f, 22f), "x" + ConcordiaSettings.MouseSensitivity.ToString("F2"), _small);

            GUI.Label(new Rect(cx, y + ph - 26f, pw - 40f, 18f), "I  closes the menu  ·  changes save immediately", _small);
        }

        void SkillSheet(float w, float h)
        {
            float pw = Mathf.Min(1080f, w - 48f), ph = Mathf.Min(620f, h - 80f);
            float x = (w - pw) * 0.5f, y = (h - ph) * 0.5f;
            GUI.color = new Color(0.03f, 0.02f, 0.015f, 0.92f);
            GUI.DrawTexture(new Rect(x, y, pw, ph), _white);
            GUI.color = Color.white;
            var head = SkillLattice.FromKernel
                ? SkillLattice.CatalogCount + " skills  ·  " + SkillLattice.TrainedCount + " trained"
                : "Skills  ·  unbound";
            GUI.Label(new Rect(x + 18, y + 12, pw - 36, 24), head, _title);
            GUI.Label(new Rect(x + 18, y + 38, pw - 36, 18), SkillLattice.HudLine(), _small);
            if (!SkillLattice.FromKernel)
            {
                GUI.Label(new Rect(x + 18, y + 70, pw - 36, 80),
                    "The catalog lives on Concord. This overlay stays empty until Concord answers. Kit arts are not this lattice.",
                    _small);
                return;
            }
            int cols = Mathf.Max(1, SkillLattice.Groups.Count);
            float colW = (pw - 36f) / cols;
            for (int g = 0; g < cols; g++)
            {
                var group = SkillLattice.Groups[g];
                float cx = x + 18 + colW * g;
                var title = group == SkillLattice.Group ? "▸ " + group.ToUpperInvariant() : group.ToUpperInvariant();
                if (GUI.Button(new Rect(cx, y + 62, colW - 10, 24), title, _btn))
                    SkillLattice.Group = group;
                float yy = y + 92f;
                for (int i = 0; i < SkillLattice.All.Count; i++)
                {
                    var row = SkillLattice.All[i];
                    if (row.group != group) continue;
                    var mark = row.skillType == SkillLattice.ActiveSkill ? "▸ " : "  ";
                    var label = mark + SkillLattice.PrettySkill(row.skillType) + "  L" + row.level;
                    if (GUI.Button(new Rect(cx, yy, colW - 10, 22), label, _btn))
                    {
                        SkillLattice.Group = group;
                        SkillLattice.ActiveSkill = row.skillType;
                    }
                    yy += 24f;
                    if (yy > y + ph - 36f) break;
                }
            }
        }

        void DrawInvCol(float x, float y, float w, string title, bool weaponsOnly)
        {
            GUI.Label(new Rect(x, y, w, 20), title, _center);
            float yy = y + 26f;
            var items = KitBag.Items;
            if (items.Count == 0)
            {
                GUI.Label(new Rect(x, yy, w, 36), weaponsOnly ? "No other kit yet. Q cycles faction steel." : "Empty hands. Take from the ring.", _small);
                return;
            }
            for (int i = 0; i < items.Count; i++)
            {
                var it = items[i];
                if (weaponsOnly && it.kind != "weapon") continue;
                if (!weaponsOnly && it.kind == "weapon") continue;
                var label = (it.id == KitBag.Equipped ? "▸ " : "  ") + it.name;
                if (!string.IsNullOrEmpty(it.affixLine)) label += "  ·  " + it.affixLine;
                if (weaponsOnly)
                {
                    if (GUI.Button(new Rect(x, yy, w - 8, 32), label, _btn))
                        player.HoldFromBag(it.stem);
                }
                else
                    GUI.Label(new Rect(x, yy, w - 8, 28), label, _small);
                yy += 36f;
                if (yy > y + 300f) break;
            }
        }

        void DrawSkillCol(float x, float y, float w)
        {
            GUI.Label(new Rect(x, y, w, 40),
                SkillLattice.FromKernel
                    ? "K  " + SkillLattice.CatalogCount + " skills"
                    : "K  lattice unbound", _small);
        }

        void Rings(float w)
        {
            if (QuietExplore) return;
            float cx = w - 78f;
            float cy = 78f;
            DrawRing(cx, cy, 62, player.hp / 100f, new Color(0.78f, 0.18f, 0.16f));
            DrawRing(cx, cy, 48, player.stamina / 100f, new Color(0.86f, 0.64f, 0.22f));
            DrawRing(cx, cy, 34, player.poise / 16f, new Color(0.42f, 0.72f, 0.82f));
            if (WorldBoss.Live && WorldBoss.Live.HpPct >= 0f)
                DrawRing(cx, cy + 86f, 44, WorldBoss.Live.HpPct, new Color(0.78f, 0.22f, 0.16f));
        }

        void DrawRing(float cx, float cy, float size, float t, Color c)
        {
            t = Mathf.Clamp01(t);
            var r = new Rect(cx - size * 0.5f, cy - size * 0.5f, size, size);
            GUI.color = new Color(0.06f, 0.04f, 0.03f, 0.55f);
            if (_ring) GUI.DrawTexture(r, _ring);
            GUI.color = new Color(c.r, c.g, c.b, 0.18f + 0.72f * t);
            if (_ring) GUI.DrawTexture(new Rect(cx - size * 0.5f * t, cy - size * 0.5f * t, size * t, size * t), _ring);
            GUI.color = Color.white;
        }

        void Minimap(float h)
        {
            const float s = 118f;
            float x = 22f;
            float y = h - s - 28f;
            GUI.color = new Color(0.04f, 0.05f, 0.04f, 0.62f);
            if (_ring) GUI.DrawTexture(new Rect(x, y, s, s), _ring);
            GUI.color = Color.white;
            var origin = player.transform.position;
            float scale = 0.42f;
            void Dot(Vector3 world, Color c, float px)
            {
                var d = world - origin;
                d.y = 0f;
                float mx = x + s * 0.5f + d.x * scale;
                float my = y + s * 0.5f - d.z * scale;
                if (mx < x + 6 || mx > x + s - 6 || my < y + 6 || my > y + s - 6) return;
                GUI.color = c;
                GUI.DrawTexture(new Rect(mx - px * 0.5f, my - px * 0.5f, px, px), _white);
                GUI.color = Color.white;
            }
            GUI.color = new Color(0.95f, 0.9f, 0.7f, 0.95f);
            GUI.DrawTexture(new Rect(x + s * 0.5f - 3, y + s * 0.5f - 3, 6, 6), _white);
            GUI.color = Color.white;
            foreach (var c in CityAtlas.For(player.world))
                Dot(new Vector3(c.x, 0f, c.z), new Color(0.85f, 0.7f, 0.35f), 5f);
            foreach (var g in FindObjectsByType<DungeonGate>(FindObjectsInactive.Exclude))
                if (g) Dot(g.transform.position, new Color(0.55f, 0.35f, 0.2f), 5f);
            if (WorldBoss.Live)
                Dot(WorldBoss.Live.transform.position, new Color(0.9f, 0.18f, 0.12f), 7f);
            foreach (var n in FindObjectsByType<GuestNpc>(FindObjectsInactive.Exclude))
                if (n) Dot(n.transform.position, new Color(0.75f, 0.82f, 0.55f), 3f);
            foreach (var host in FindObjectsByType<Hostile>(FindObjectsInactive.Exclude))
                if (host) Dot(host.transform.position, new Color(0.82f, 0.18f, 0.14f), 4f);
            foreach (var b in FindObjectsByType<QuestBeacon>(FindObjectsInactive.Exclude))
            {
                if (!b || !BeaconMatchesQuest(b)) continue;
                Dot(b.transform.position, new Color(1f, 0.82f, 0.22f), 6f);
            }
            if (player.world == WorldId.Hub)
                foreach (var g in Canon.Gates)
                    Dot(new Vector3(Mathf.Cos(g.angle), 0f, Mathf.Sin(g.angle)) * Canon.RingRadius, g.color, 4f);
        }

        // Read-only ConKay projection of the player from Concord Link, shown
        // while Tab is held alongside the keybind hints (one "info" gesture).
        void SystemPanel(float w, float h)
        {
            var bridge = Concordia.GameplayCore.GameplayCoreBridge.Live;
            if (bridge == null || bridge.ConcordLink == null) return;
            var snapshot = bridge.ConcordLink.InspectPlayer();
            var pw = Mathf.Min(560f, w - 48f);
            var ph = Mathf.Min(430f, h - 90f);
            var x = w - pw - 24f;
            var y = 74f;
            GUI.color = new Color(0.025f, 0.055f, 0.07f, 0.94f);
            GUI.DrawTexture(new Rect(x, y, pw, ph), _white);
            GUI.color = new Color(0.16f, 0.46f, 0.54f, 0.9f);
            GUI.DrawTexture(new Rect(x, y, 4f, ph), _white);
            GUI.color = Color.white;
            GUI.Label(new Rect(x + 18f, y + 14f, pw - 36f, 24f), snapshot.title, _systemTitle);
            GUI.Label(new Rect(x + 18f, y + 40f, pw - 36f, 18f), "ConKay projection  ·  " + snapshot.viewerRole + "  ·  " + snapshot.confidence, _systemSmall);
            GUI.Label(new Rect(x + 18f, y + 62f, pw - 36f, 34f), snapshot.why, _systemMuted);
            var yy = y + 104f;
            var shown = 0;
            for (var i = 0; i < snapshot.facts.Count && shown < 9; i++)
            {
                var fact = snapshot.facts[i];
                if (fact == null || string.IsNullOrEmpty(fact.key)) continue;
                GUI.Label(new Rect(x + 18f, yy, pw - 36f, 20f), fact.key + "  " + fact.value, _systemFact);
                yy += 21f;
                shown++;
            }
            if (snapshot.events.Count > 0)
            {
                yy += 8f;
                GUI.Label(new Rect(x + 18f, yy, pw - 36f, 18f), "RECENT CONSEQUENCES", _systemSmall);
                yy += 20f;
                var first = Mathf.Max(0, snapshot.events.Count - 3);
                for (var i = first; i < snapshot.events.Count && yy < y + ph - 46f; i++)
                {
                    var evt = snapshot.events[i];
                    if (evt == null) continue;
                    GUI.Label(new Rect(x + 18f, yy, pw - 36f, 18f), evt.kind + "  ·  " + evt.title, _systemFact);
                    yy += 19f;
                }
            }
            GUI.Label(new Rect(x + 18f, y + ph - 28f, pw - 36f, 18f), "release Tab  ·  source: Concord Link  ·  read-only", _systemMuted);
            GUI.color = Color.white;
        }

        static Texture2D Disc(int n)
        {
            var tex = new Texture2D(n, n, TextureFormat.RGBA32, false);
            tex.wrapMode = TextureWrapMode.Clamp;
            tex.filterMode = FilterMode.Bilinear;
            float mid = (n - 1) * 0.5f;
            for (int y = 0; y < n; y++)
            for (int x = 0; x < n; x++)
            {
                float d = Mathf.Sqrt((x - mid) * (x - mid) + (y - mid) * (y - mid)) / mid;
                float a = d < 0.92f ? 1f : d < 1f ? 1f - (d - 0.92f) / 0.08f : 0f;
                tex.SetPixel(x, y, new Color(1f, 1f, 1f, a));
            }
            tex.Apply();
            return tex;
        }

        void Compass(float w)
        {
            if (!player.cam) return;
            float cx = w * 0.5f;
            float heading = player.cam.yaw;
            GUI.color = new Color(0f, 0f, 0f, 0.35f);
            GUI.DrawTexture(new Rect(cx - 160, 24, 320, 18), _white);
            GUI.color = Color.white;
            void Tick(string s, float worldYaw)
            {
                float d = Mathf.DeltaAngle(heading * Mathf.Rad2Deg, worldYaw * Mathf.Rad2Deg);
                float x = cx + d / 90f * 70f;
                if (Mathf.Abs(d) < 80f)
                    GUI.Label(new Rect(x - 10, 22, 20, 18), s, _center);
            }
            Tick("N", Mathf.PI);
            Tick("E", -Mathf.PI / 2f);
            Tick("S", 0f);
            Tick("W", Mathf.PI / 2f);
            // Hub gates speak as wind/light on the arch (WorldGate), not a word here.
            if (player.world != WorldId.Hub)
            {
                var fwd = player.cam.PlanarForward;
                float cityBest = 0.72f;
                string cityName = null;
                foreach (var c in CityAtlas.For(player.world))
                {
                    var to = new Vector3(c.x, 0f, c.z) - player.transform.position;
                    to.y = 0f;
                    if (to.sqrMagnitude < 16f) continue;
                    float dot = Vector3.Dot(fwd.normalized, to.normalized);
                    if (dot > cityBest) { cityBest = dot; cityName = c.name; }
                }
                if (!string.IsNullOrEmpty(cityName))
                    GUI.Label(new Rect(cx - 120, 42, 240, 18), cityName, _center);
            }
        }

        void Prompt(float w, float h)
        {
            var line = player.prompt;
            if (string.IsNullOrEmpty(line)) line = RoadWorld.NearLine;
            var bridge = Concordia.GameplayCore.GameplayCoreBridge.Live;
            var resolution = bridge == null ? null : bridge.ResolveInteraction(player.transform.position);
            var detail = resolution != null && resolution.found
                ? (resolution.available ? "Verbs: " + resolution.VerbLine() : "Why unavailable: " + resolution.why)
                : null;
            if (string.IsNullOrEmpty(line) && string.IsNullOrEmpty(detail)) return;
            float ph = string.IsNullOrEmpty(detail) ? 36 : 54;
            GUI.color = new Color(0f, 0f, 0f, 0.5f);
            GUI.DrawTexture(new Rect(w * 0.5f - 240, h - 92, 480, ph), _white);
            GUI.color = Color.white;
            if (!string.IsNullOrEmpty(line)) GUI.Label(new Rect(w * 0.5f - 230, h - 90, 460, 32), line, _prompt);
            if (!string.IsNullOrEmpty(detail)) GUI.Label(new Rect(w * 0.5f - 230, h - 64, 460, 20), detail, _small);
        }

        void Toast(float w)
        {
            if (_announceT <= 0f || _liveFilm) return;
            if (string.IsNullOrEmpty(_announceLine) && string.IsNullOrEmpty(_announceTitle)) return;
            float t = _announceT / Mathf.Max(_liveDur, 0.2f);
            float a = t > 0.8f ? (1f - t) / 0.2f : t < 0.2f ? t / 0.2f : 1f;
            GUI.color = new Color(0.05f, 0.03f, 0.02f, 0.72f * a);
            GUI.DrawTexture(new Rect(w * 0.5f - 280, 118, 560, 48), _white);
            GUI.color = new Color(1f, 1f, 1f, a);
            var line = string.IsNullOrEmpty(_announceTitle) ? _announceLine : _announceTitle + "  ·  " + _announceLine;
            GUI.Label(new Rect(w * 0.5f - 270, 122, 540, 40), line, _center);
            GUI.color = Color.white;
        }

        void Arrival(float w, float h)
        {
            if (_announceT <= 0f || !_liveFilm || string.IsNullOrEmpty(_announceTitle)) return;
            float t = _announceT / Mathf.Max(_liveDur, 0.2f);
            float a = t > 0.75f ? (1f - t) / 0.25f : t < 0.25f ? t / 0.25f : 1f;
            GUI.color = new Color(0f, 0f, 0f, 0.55f * a);
            GUI.DrawTexture(new Rect(0, h * 0.38f, w, h * 0.24f), _white);
            GUI.color = new Color(1f, 1f, 1f, a);
            GUI.Label(new Rect(40, h * 0.40f, w - 80, 54), _announceTitle, _card);
            GUI.color = new Color(0.92f, 0.82f, 0.62f, a);
            GUI.Label(new Rect(80, h * 0.50f, w - 160, 40), _announceLine, _cardSub);
            GUI.color = Color.white;
        }

        void ConsequenceFeed(float w, float h)
        {
            int n = WorldClock.FeedCount;
            if (n <= 0 || player.talkOpen || player.menuOpen || player.skillOpen) return;
            float fw = 320f;
            float fh = 18f + n * 16f;
            float x = w - fw - 18f;
            float y = 28f;
            GUI.color = new Color(0f, 0f, 0f, 0.42f);
            GUI.DrawTexture(new Rect(x, y, fw, fh), _white);
            GUI.color = new Color(0.86f, 0.78f, 0.62f, 0.92f);
            for (int i = 0; i < n; i++)
            {
                var beat = WorldClock.FeedAt(i);
                if (string.IsNullOrEmpty(beat.line)) continue;
                var prefix = string.IsNullOrEmpty(beat.channel) ? "" : beat.channel + "  ·  ";
                GUI.Label(new Rect(x + 10, y + 6 + i * 16f, fw - 20, 16), prefix + beat.line, _small);
            }
            GUI.color = Color.white;
        }

        void FocusScan(float w, float h)
        {
            if (!FocusHeld() && !DebugHud) return;
            var field = WorldField.HudLine(player.world, player.transform.position);
            if (!FocusHeld()) return;
            if (string.IsNullOrEmpty(field)) field = WorldClock.NearbyAct;
            if (string.IsNullOrEmpty(field)) return;
            GUI.color = new Color(0.04f, 0.05f, 0.06f, 0.62f);
            GUI.DrawTexture(new Rect(w * 0.5f - 260, h - 148, 520, 40), _white);
            GUI.color = Color.white;
            GUI.Label(new Rect(w * 0.5f - 250, h - 144, 500, 32), field, _center);
        }

        void PartyStrip()
        {
            if (QuietExplore) return;
            var run = ConcordClient.RunLine;
            bool party = !string.IsNullOrEmpty(ConcordClient.PartyLine)
                && ConcordClient.PartyLine != "PARTY  ·  you";
            if (string.IsNullOrEmpty(run) && !party) return;
            float y = DebugHud ? 176f : 70f;
            float extra = string.IsNullOrEmpty(run) ? 0f : 18f;
            GUI.color = new Color(0f, 0f, 0f, 0.4f);
            GUI.DrawTexture(new Rect(22, y, 268, 22 + extra), _white);
            GUI.color = Color.white;
            GUI.Label(new Rect(32, y + 2, 250, 16), ConcordClient.PartyLine, _small);
            if (!string.IsNullOrEmpty(run))
                GUI.Label(new Rect(32, y + 18, 250, 16), run, _small);
        }

        void PlotBar(float w, float h)
        {
            var plot = Plots.Nearby;
            if (plot == null || player.talkOpen || player.menuOpen || player.skillOpen) return;
            float pw = 520f, ph = 72f;
            float x = (w - pw) * 0.5f, y = h - 118f;
            GUI.color = new Color(0.05f, 0.03f, 0.02f, 0.88f);
            GUI.DrawTexture(new Rect(x, y, pw, ph), _white);
            GUI.color = Color.white;
            GUI.Label(new Rect(x + 12, y + 6, pw - 24, 32), plot.text, _small);
            if (GUI.Button(new Rect(x + 12, y + 40, 150, 24), "Expose", _btn))
                Plots.Intervene("expose");
            if (GUI.Button(new Rect(x + 176, y + 40, 150, 24), "Abet", _btn))
                Plots.Intervene("abet");
            if (GUI.Button(new Rect(x + 340, y + 40, 166, 24), "Ignore", _btn))
                Plots.Intervene("ignore");
        }

        bool HasFoe()
        {
            FindFocus(out var host, out _);
            return host != null;
        }

        void FindFocus(out Hostile host, out TrainingDummy dummy)
        {
            host = null;
            dummy = null;
            float best = 22f;
            var origin = player.transform.position;
            var fwd = player.cam ? player.cam.PlanarForward : player.transform.forward;
            foreach (var h in FindObjectsByType<Hostile>(FindObjectsInactive.Exclude))
            {
                if (!h) continue;
                var to = h.transform.position - origin;
                to.y = 0f;
                var dist = to.magnitude;
                if (dist > best || dist < 0.4f) continue;
                if (Vector3.Dot(fwd.normalized, to.normalized) < 0.25f) continue;
                best = dist;
                host = h;
                dummy = h.GetComponent<TrainingDummy>() ?? h.GetComponentInParent<TrainingDummy>();
            }
            if (host != null) return;
            foreach (var d in FindObjectsByType<TrainingDummy>(FindObjectsInactive.Exclude))
            {
                if (!d || d.hp <= 0f) continue;
                var to = d.transform.position - origin;
                to.y = 0f;
                var dist = to.magnitude;
                if (dist > 8f || dist < 0.4f) continue;
                if (Vector3.Dot(fwd.normalized, to.normalized) < 0.35f) continue;
                dummy = d;
                return;
            }
        }

        string ActorLabel(Component c)
        {
            if (!c) return "foe";
            var genome = c.GetComponent<CreatureGenome>() ?? c.GetComponentInParent<CreatureGenome>();
            if (genome != null)
            {
                var species = genome.speciesId;
                if (string.IsNullOrEmpty(species)) species = "creature";
                species = KitBag.PrettyWeapon(species);
                if (genome.fly || CreatureGenome.Winged(genome.topology))
                    return player.world == WorldId.Hub ? "Court bird" : species;
                return species;
            }
            var n = c.gameObject.name ?? "";
            if (n.StartsWith("Evo_", System.StringComparison.OrdinalIgnoreCase))
                n = n.Substring(4);
            if (n.IndexOf("hub-flock", System.StringComparison.OrdinalIgnoreCase) >= 0)
                return "Court bird";
            if (n.IndexOf("grove-bird", System.StringComparison.OrdinalIgnoreCase) >= 0)
                return "Grove bird";
            return KitBag.PrettyWeapon(n);
        }

        void TargetBar(float w)
        {
            FindFocus(out var host, out var dummy);
            var peril = Hostile.TelegraphKind;
            if (dummy == null && host == null && string.IsNullOrEmpty(peril)) return;
            float cx = w * 0.5f;
            float y = 64f;
            GUI.color = new Color(0f, 0f, 0f, 0.5f);
            GUI.DrawTexture(new Rect(cx - 160, y, 320, string.IsNullOrEmpty(peril) ? 36 : 52), _white);
            GUI.color = Color.white;
            var label = dummy ? ActorLabel(dummy) : (host ? ActorLabel(host) : "foe");
            // SY-C14: behind cf.hud.enemyHealthBars the fill derives
            // through EnemyHealthBar.Fraction from real hp/maxHp
            // (-1 = hidden: dead/no-server-hp); flag off = legacy.
            float hpT = 1f;
            if (dummy)
            {
                if (Aura.ConcordiaFlags.On(Aura.ConcordiaFlags.HudEnemyHealthBars))
                {
                    float f = Aura.EnemyHealthBar.Fraction(dummy.hp, dummy.maxHp, true);
                    hpT = f < 0f ? 0f : f;
                }
                else hpT = Mathf.Clamp01(dummy.hp / dummy.maxHp);
            }
            GUI.Label(new Rect(cx - 150, y + 2, 300, 16), label, _center);
            DrawBar(cx - 140, y + 20, 280, 8, hpT, new Color(0.82f, 0.16f, 0.14f));
            if (!string.IsNullOrEmpty(peril))
            {
                var hint = peril == "thrust" ? "Thrust — X"
                    : peril == "sweep" ? "Sweep — Space"
                    : peril == "grab" ? "Grab — X"
                    : peril;
                GUI.Label(new Rect(cx - 150, y + 30, 300, 18), hint, _center);
            }
        }

        static bool BeaconMatchesQuest(QuestBeacon b)
        {
            if (b.tokens == null || QuestLog.Active.Count == 0) return false;
            foreach (var a in QuestLog.Active)
            {
                var objs = a.quest?.objectives;
                if (objs == null) continue;
                foreach (var o in objs)
                {
                    if (o == null || string.IsNullOrEmpty(o.target)) continue;
                    foreach (var tok in b.tokens)
                        if (QuestLog.Hit(new HashSet<string> { QuestLog.Norm(tok) }, o.target)
                            || QuestLog.Norm(tok) == QuestLog.Norm(o.target))
                            return true;
                }
            }
            return false;
        }

        static void DrawBar(float x, float y, float w, float h, float t, Color c)
        {
            t = Mathf.Clamp01(t);
            GUI.color = new Color(0.08f, 0.06f, 0.04f, 0.95f);
            GUI.DrawTexture(new Rect(x, y, w, h), Texture2D.whiteTexture);
            GUI.color = c;
            GUI.DrawTexture(new Rect(x, y, w * t, h), Texture2D.whiteTexture);
            GUI.color = Color.white;
        }
    }
}
