// server/domains/printers.js
//
// A person's own 3D printers, for the screen and for their agent alike. The
// work happens on their computer through Concord Local (lib/concord-local/printing.js).
//   list    { }                                         printers, and whether each can be reached
//   status  { printerId }                               what the printer says right now
//   parts   { buildId }                                 which parts of a ConKay design are 3D printed
//   print   { printerId, buildId, part, material }      sends one part of a ConKay design; the person approves it on their device
//   jobs    { }                                         what was sent, and how it went
//   pause | resume | stop { printerId }

import { controlPrinter, jobsForUser, listPrinters, printableParts, printerStatus, printPart } from "../lib/concord-local/printing.js";

const userOf = (ctx) => ctx?.actor?.userId || ctx?.userId || null;
const signIn = { ok: false, error: "auth_required", message: "Sign in to use your printers." };

export default function registerPrinterActions(registerLensAction) {
  const answer = async (ctx, fn) => {
    const userId = userOf(ctx);
    if (!userId) return signIn;
    try {
      const r = await fn(String(userId));
      return r.ok === false ? { ok: false, error: r.error, message: r.message } : { ok: true, result: r };
    } catch {
      return { ok: false, error: "printer_error", message: "That did not work. Try again." };
    }
  };
  registerLensAction("printers", "list", (ctx) => answer(ctx, (u) => ({ printers: listPrinters(u) })));
  registerLensAction("printers", "jobs", (ctx) => answer(ctx, (u) => ({ jobs: jobsForUser(u) })));
  registerLensAction("printers", "status", (ctx, _a, p = {}) => answer(ctx, (u) => printerStatus(u, p.printerId)));
  registerLensAction("printers", "parts", (ctx, _a, p = {}) => answer(ctx, async (u) => {
    const r = await printableParts(ctx.db, u, p.buildId);
    return r.ok ? { ...r, parts: r.parts.map(({ stl: _stl, ...rest }) => rest) } : r;
  }));
  registerLensAction("printers", "print", (ctx, _a, p = {}) => answer(ctx, (u) => printPart(ctx.db, u, p)));
  registerLensAction("printers", "pause", (ctx, _a, p = {}) => answer(ctx, (u) => controlPrinter(u, p.printerId, "pause")));
  registerLensAction("printers", "resume", (ctx, _a, p = {}) => answer(ctx, (u) => controlPrinter(u, p.printerId, "resume")));
  // What an approval card says about the print it would stop, in the printer's own words.
  registerLensAction("printers", "record-line", (ctx, _a, p = {}) => answer(ctx, async (u) => {
    const r = await printerStatus(u, p.input?.printerId);
    return r.ok === false ? r : { text: [r.name, r.status.state, r.status.file, r.status.progress === null ? null : `${Math.round(r.status.progress * 100)}% done`].filter(Boolean).join(" · ") };
  }));
  registerLensAction("printers", "stop", (ctx, _a, p = {}) => answer(ctx, (u) => controlPrinter(u, p.printerId, "stop")));
}
