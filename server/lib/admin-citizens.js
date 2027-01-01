// server/lib/admin-citizens.js
//
// The extra copies of the starter citizens, one pair per restart (see emergent/starter-citizens.js).
//
//   GET  /api/admin/citizens/starter-copies   how many there are; changes nothing
//   POST /api/admin/citizens/starter-copies   { action: "retire" }   put them to sleep
//                                             { action: "restore" }  bring them back

import { retireStarterCopies, restoreStarterCopies } from "../emergent/starter-citizens.js";

export function mountAdminCitizenRoutes(app, { requireRole, getDb, getEmergents, scheduler = null, log = () => {} }) {
  const gate = requireRole("owner", "admin", "founder");
  const failed = (res, e) => res.status(500).json({ ok: false, error: String(e?.message || e) });

  app.get("/api/admin/citizens/starter-copies", gate, (_req, res) => {
    try { return res.json(retireStarterCopies({ db: getDb(), emergents: getEmergents() })); } catch (e) { return failed(res, e); }
  });

  app.post("/api/admin/citizens/starter-copies", gate, (req, res) => {
    const action = req.body?.action;
    if (action !== "retire" && action !== "restore") return res.status(400).json({ ok: false, error: "action must be retire or restore" });
    try {
      const out = action === "retire"
        ? retireStarterCopies({ db: getDb(), emergents: getEmergents(), scheduler, apply: true })
        : restoreStarterCopies({ db: getDb() });
      log("warn", "admin_starter_copies", { action, by: req.user?.id || null, copies: out.copies ?? out.restored });
      return res.json(out);
    } catch (e) { return failed(res, e); }
  });
}
