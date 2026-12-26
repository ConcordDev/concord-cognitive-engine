// server/lib/concordia-integration-index.js
// Importing this module registers every integrated Concordia system with
// the shared consumer. Phase registration modules are added here as each
// integration phase lands; gateway + concordia domain import only this.
import {
  registerConcordiaSystem,
  concordiaSystemCatalog,
  dispatchConcordiaSystem,
  forgetConcordiaSystemUser,
} from "./concordia-system-consumer.js";

// Phase registrations (appended per phase; each import registers its systems).
import "./concordia-integration-phase1.js";
import "./concordia-integration-phase2.js";
import "./concordia-integration-phase3.js";
import "./concordia-integration-phase4.js";
import "./concordia-integration-phase5.js"; // Pass 2 catalog closure

export {
  registerConcordiaSystem,
  concordiaSystemCatalog,
  dispatchConcordiaSystem,
  forgetConcordiaSystemUser,
};
