/**
 * Domain Action Module Loader
 *
 * Loads all 23 super-lens domain modules and exports them as an array.
 * Each module exports a default function: (registerLensAction) => void
 *
 * Usage in server.js:
 *   import domainModules from './domains/index.js';
 *   domainModules.forEach(mod => mod(registerLensAction));
 */

import healthcare from './healthcare.js';
import trades from './trades.js';
import food from './food.js';
import retail from './retail.js';
import household from './household.js';
import accounting from './accounting.js';
import agriculture from './agriculture.js';
import logistics from './logistics.js';
import education from './education.js';
import legal from './legal.js';
import nonprofit from './nonprofit.js';
import realestate from './realestate.js';
// Distinct from `realestate.js` above (a personal listing/search/calculator
// CRM registered under domain string "realestate"): this is the genuine
// in-world property market registered under "real_estate" (underscore) —
// buy/sell/lease real Concordia world_buildings with real wallet debits.
// Never previously imported anywhere, so the whole domain (10 macros,
// including tick_rentals and its Wave 4 rent-collection heartbeat) was
// dark in production despite a real, already-shipped frontend
// (WorldPropertiesPanel.tsx) calling it.
import realEstateWorld from './real-estate.js';
import fitness from './fitness.js';
import creative from './creative.js';
import manufacturing from './manufacturing.js';
import environment from './environment.js';
import government from './government.js';
import aviation from './aviation.js';
import events from './events.js';
import science from './science.js';
import security from './security.js';
import services from './services.js';
import notary from './notary.js';
import insurance from './insurance.js';
import crypto from './crypto.js';
import code from './code.js';
import math from './math.js';
import translation from './translation.js';
import bio from './bio.js';
import quantum from './quantum.js';
import art from './art.js';
import answers from './answers.js';
import platform from './platform.js';
import neuro from './neuro.js';
import physics from './physics.js';
import chem from './chem.js';
import hypothesis from './hypothesis.js';
import timeline from './timeline.js';
import ethics from './ethics.js';
import debug from './debug.js';
import lab from './lab.js';
import research from './research.js';
import townSquare from './town-square.js';
import sharedComputers from './shared-computers.js';
import chat from './chat.js';
import commandcenter from './commandcenter.js';
import commonsense from './commonsense.js';
import concordLinkFrontier from './concord-link-frontier.js';
import docs from './docs.js';
import eco from './eco.js';
import entity from './entity.js';
import goals from './goals.js';
import grounding from './grounding.js';
import organ from './organ.js';
import suffering from './suffering.js';
import temporal from './temporal.js';
import vote from './vote.js';
import transfer from './transfer.js';
import inference from './inference.js';
import fractal from './fractal.js';
import globalDomain from './global.js';
import market from './market.js';
import markets from './markets.js';
import printers from './printers.js';
import publicLookup from './public-lookup.js';
import message from './message.js';
import meta from './meta.js';
import metacognition from './metacognition.js';
import metalearning from './metalearning.js';
import news from './news.js';
import meditation from './meditation.js';
import social from './social.js';
import dxPlatform from './dx-platform.js';
import observe from './observe.js';
import ops from './ops.js';
import productivity from './productivity.js';
import reflection from './reflection.js';
import wellness from './wellness.js';
import repos from './repos.js';
import resonance from './resonance.js';
import admin from './admin.js';
import affect from './affect.js';
import alliance from './alliance.js';
import ar from './ar.js';
import attention from './attention.js';
import audit from './audit.js';
import billing from './billing.js';
import board from './board.js';
import anon from './anon.js';
import appmaker from './appmaker.js';
import cri from './cri.js';
import integrations from './integrations.js';
import legacy from './legacy.js';
import offline from './offline.js';
import queue from './queue.js';
import schema from './schema.js';
import tick from './tick.js';
import lock from './lock.js';
import usbLease from './usb-lease.js';
import fork from './fork.js';
import creationSingularity from './creation-singularity.js';
import invariant from './invariant.js';
import pets from './pets.js';
import parenting from './parenting.js';
import questmarket from './questmarket.js';
import diy from './diy.js';
import materials from './materials.js';
import agents from './agents.js';
import analytics from './analytics.js';
import animation from './animation.js';
import astronomy from './astronomy.js';
import automotive from './automotive.js';
import bridge from './bridge.js';
import calendar from './calendar.js';
import carpentry from './carpentry.js';
import collab from './collab.js';
import construction from './construction.js';
import consulting from './consulting.js';
import cooking from './cooking.js';
import council from './council.js';
import creativewriting from './creativewriting.js';
import custom from './custom.js';
import daily from './daily.js';
import database from './database.js';
import dtus from './dtus.js';
import debate from './debate.js';
import defense from './defense.js';
import desert from './desert.js';
import disputes from './disputes.js';
import electrical from './electrical.js';
import emergencyservices from './emergencyservices.js';
import energy from './energy.js';
import engineering from './engineering.js';
import conkaySheetmetalGauge from './conkay-sheetmetal-gauge.js';
import conkaySheetmetalDuct from './conkay-sheetmetal-duct.js';
import conkayDesign from './conkay-design.js';
import conkayKnowledge from './conkay-knowledge.js';
import conkayNorthstar from './conkay-northstar.js';
import conkaySafety from './conkay-safety.js';
import conkaySheetmetal from './conkay-sheetmetal.js';
import experience from './experience.js';
import exportdomain from './exportdomain.js';
import fashion from './fashion.js';
import feed from './feed.js';
import filmstudios from './filmstudios.js';
import finance from './finance.js';
import forestry from './forestry.js';
import forum from './forum.js';
import game from './game.js';
import gamedesign from './gamedesign.js';
import geology from './geology.js';
import history from './history.js';
import homeimprovement from './homeimprovement.js';
import hr from './hr.js';
import hvac from './hvac.js';
import landscaping from './landscaping.js';
import lawenforcement from './lawenforcement.js';
import linguistics from './linguistics.js';
import marketing from './marketing.js';
import masonry from './masonry.js';
import mentalhealth from './mentalhealth.js';
import mentorship from './mentorship.js';
import mining from './mining.js';
import ocean from './ocean.js';
import pharmacy from './pharmacy.js';
import philosophy from './philosophy.js';
import photography from './photography.js';
import photosDarkroom from './photos-darkroom.js';
import readingRoom from './reading-room.js';
import plumbing from './plumbing.js';
import podcast from './podcast.js';
import poetry from './poetry.js';
import privacy from './privacy.js';
import projects from './projects.js';
import robotics from './robotics.js';
import space from './space.js';
import sports from './sports.js';
import supplychain from './supplychain.js';
import telecommunications from './telecommunications.js';
import travel from './travel.js';
import deities from './deities.js';
import urbanplanning from './urbanplanning.js';
import veterinary from './veterinary.js';
import artistry from './artistry.js';
import atlas from './atlas.js';
import graph from './graph.js';
import gmail from './gmail.js';
import slack from './slack.js';
import sheets from './sheets.js';
import githubConnector from './github.js';
import notion from './notion.js';
import importdomain from './importdomain.js';
import ingest from './ingest.js';
import latticeSeed from './lattice-seed.js';
import law from './law.js';
import marketplace from './marketplace.js';
import ml from './ml.js';
import musicDomain from './music.js';
import paper from './paper.js';
import reasoning from './reasoning.js';
import sim from './sim.js';
import srs from './srs.js';
import studioDomain from './studio.js';
import thread from './thread.js';
import vault, { setAdmissionProtectionHandler } from './vault.js';
import { protectDtuRow } from '../lib/dtu-protection.js';
import voice from './voice.js';
import wallet from './wallet.js';
import welding from './welding.js';
import whiteboard from './whiteboard.js';
import predict from './predict.js';
import dila from './dila.js';
import browserOrgan from './browser-organ.js';
import sentinel from './sentinel.js';
import traceFabric from './trace-fabric.js';
import mcpExecutionBridge from './mcp-execution-bridge.js';
import incidentEngine from './incident-engine.js';
import researchFrontier from './research-frontier.js';
import opportunityEngine from './opportunity-engine.js';
import world from './world.js';
import all from './all.js';
import crafting from './crafting.js';
import settings from './settings.js';
import creator from './creator.js';
import federation from './federation.js';
import blackMarket from './black-market.js';
import society from './society.js';
import gallery from './gallery.js';
import classroom from './classroom.js';
import syncLens from './sync.js';
import uxSuite from './ux-suite.js';
import worldCreator from './world-creator.js';
import expeditionJournal from './expedition-journal.js';
import bounties from './bounties.js';
import frontier from './frontier.js';
import subWorlds from './sub-worlds.js';
import sentinelLens from './sentinel.js';
import tournamentsLens from './tournaments.js';
import meshLens from './mesh.js';
import cognitiveReplay from './cognitive-replay.js';
import forgeLens from './forge.js';
import understandingLens from './understanding.js';
import selfLens from './self.js';
import worldmodelLens from './worldmodel.js';
import savedLens from './saved.js';
import inheritance from './inheritance.js';
import personas from './personas.js';
import psyops from './psyops.js';
import tools from './tools.js';
import goddessLens from './goddess.js';
import cognitionLens from './cognition.js';
import sandboxLens from './sandbox.js';
import rootLens from './root.js';
import codeQualityDomain from './code-quality.js';
import genesisDomain from './genesis.js';
import sponsorshipDomain from './sponsorship.js';
import stakingDomain from './staking.js';
import systemDomain from './system.js';
import standardsDomain from './standards.js';
import registerSensorActions from './sensor.js';
import registerProfileActions from './profile.js';
import registerSeasonalActions from './seasonal.js';
import registerSeasonsActions from './seasons.js';
import registerSkillsActions from './skills.js';
import registerWorldsActions from './worlds.js';
import registerPresenceActions from './presence.js';
import serviceMarket from './service-market.js';
import digitalTwin from './digital-twin.js';
import registerDistrictActions from './district.js';
import registerCobuildActions from './cobuild.js';
import registerCompanionActions from './companion.js';
import handoff from './handoff.js';
import hub from './hub.js';
// `dila` already imported above (line ~218 — HEAD's block). Merge dedup.
import zuko from './zuko.js';
import polymarket from './polymarket.js';
import trading from './trading.js';
import pentester from './pentester.js';
import concordia from './concordia.js';
import constellation from './constellation.js';
// Universal Silver registry, read-only (phase 1): every compute surface scored against the solver contract.
import silver from './silver.js';
import aiCost from './ai-cost.js';
import video from './video.js';
import localBusiness from './local-business.js';
import botBuilder from './bot-builder.js';
import tenantBridge from './tenant-bridge.js';
import smsProvisioning from './sms-provisioning.js';
import clientStatus from './client-status.js';
// Civic Bonds lives primarily in MACROS (`registerCivicBondsMacros(register)`
// in server.js). Bridge the same handlers into LENS_ACTIONS so COMMON_ACTIONS
// cannot shadow civic_bonds.vote (INC-SWEEP F1 — see domains/civic-bonds.js).
import { registerCivicBondsLensActions } from './civic-bonds.js';

// ── TheVault ⇄ DTU-permanence handshake ───────────────────────────────────
//
// `domains/vault.js` exposes `setAdmissionProtectionHandler` and, until this
// entry existed, NOTHING registered against it — so every admission reported
// `protection: { applied:false, reason:'no_handler_registered' }`. Honest, but
// the archive's permanence promise was unbacked.
//
// The handler lives HERE, at the seam, rather than inside either unit:
// `lib/dtu-protection.js` stays generic (it knows nothing about curation), and
// `domains/vault.js` keeps its admission state machine untouched — importantly
// including its unit tests, which drive the seam directly and would become
// order-dependent if `registerVaultActions` installed a global handler as a
// side effect. This array is invoked exactly once, at boot
// (`server.js`: `domainModules.forEach(mod => mod(registerLensAction))`), so
// the handler is installed exactly once. It registers no macro of its own and
// ignores the registrar argument.
//
// Why `protectDtuRow` and not `protectDtuInStore`: a Vault record is minted by
// a raw `INSERT INTO dtus`, never through `STATE.dtus`/`dtu_store`, so the
// store path misses it and would honestly-but-uselessly return
// `dtu_not_found` on 100% of admissions. See the `dtus`-table section of
// `lib/dtu-protection.js`.
const registerVaultAdmissionProtection = () => {
  setAdmissionProtectionHandler(({ db, recordDtuId, curatorId }) => {
    const r = protectDtuRow(db, recordDtuId, {
      reason: "vault_admission",
      source: "vault",
      signer: curatorId || null,
      sourceId: recordDtuId,
    });
    // `applyAdmissionProtection` persists this object VERBATIM into
    // `vault_submissions.protection_flags_json` and never rolls the admission
    // back. So a failure returns real flags carrying the real reason —
    // durable and readable — rather than throwing (which would discard it as
    // an opaque `handler_threw`) or returning null (which would discard it as
    // `handler_returned_no_flags`). `protected` is the field to trust; it is
    // never `true` unless the row was really stamped and persisted.
    if (!r.ok) return { protected: false, reason: r.reason, recordDtuId: recordDtuId || null };
    return {
      protected: true,
      recordDtuId: r.dtuId,
      algo: "sha256",
      contentSha256: r.contentSha256,
      protectedAt: r.protectedAt,
      protectedBy: curatorId || null,
      source: "vault_admission",
    };
  });
};

export default [
  registerVaultAdmissionProtection,
  healthcare,
  answers,
  trades,
  food,
  retail,
  household,
  accounting,
  agriculture,
  logistics,
  education,
  legal,
  nonprofit,
  realestate,
  realEstateWorld,
  fitness,
  creative,
  manufacturing,
  environment,
  government,
  aviation,
  events,
  science,
  security,
  services,
  notary,
  insurance,
  crypto,
  code,
  math,
  translation,
  bio,
  quantum,
  art,
  platform,
  neuro,
  physics,
  chem,
  hypothesis,
  timeline,
  ethics,
  debug,
  lab,
  research,
  townSquare,
  sharedComputers,
  chat,
  commandcenter,
  commonsense,
  concordLinkFrontier,
  docs,
  eco,
  entity,
  goals,
  grounding,
  organ,
  suffering,
  temporal,
  vote,
  transfer,
  inference,
  fractal,
  globalDomain,
  market,
  markets,
  printers,
  publicLookup,
  message,
  meta,
  metacognition,
  metalearning,
  news,
  meditation,
  social,
  observe,
  ops,
  productivity,
  reflection,
  wellness,
  repos,
  resonance,
  admin,
  affect,
  alliance,
  ar,
  attention,
  audit,
  billing,
  board,
  anon,
  appmaker,
  cri,
  integrations,
  legacy,
  offline,
  queue,
  schema,
  tick,
  lock,
  usbLease,
  fork,
  creationSingularity,
  invariant,
  pets,
  parenting,
  questmarket,
  diy,
  materials,
  agents,
  analytics,
  animation,
  astronomy,
  automotive,
  bridge,
  calendar,
  carpentry,
  collab,
  construction,
  consulting,
  cooking,
  council,
  creativewriting,
  custom,
  daily,
  database,
  dtus,
  debate,
  defense,
  desert,
  disputes,
  electrical,
  emergencyservices,
  energy,
  engineering,
  conkaySheetmetalGauge,
  conkaySheetmetalDuct,
  conkayDesign,
  conkayKnowledge,
  conkayNorthstar,
  conkaySafety,
  conkaySheetmetal,
  experience,
  exportdomain,
  fashion,
  feed,
  filmstudios,
  finance,
  forestry,
  forum,
  game,
  gamedesign,
  geology,
  history,
  homeimprovement,
  hr,
  hvac,
  landscaping,
  lawenforcement,
  linguistics,
  marketing,
  masonry,
  mentalhealth,
  mentorship,
  mining,
  ocean,
  pharmacy,
  philosophy,
  photography,
  photosDarkroom,
  readingRoom,
  plumbing,
  podcast,
  poetry,
  privacy,
  projects,
  robotics,
  space,
  sports,
  supplychain,
  telecommunications,
  travel,
  deities,
  urbanplanning,
  veterinary,
  artistry,
  atlas,
  graph,
  gmail,
  slack,
  sheets,
  githubConnector,
  notion,
  importdomain,
  ingest,
  latticeSeed,
  law,
  marketplace,
  ml,
  musicDomain,
  paper,
  reasoning,
  sim,
  srs,
  studioDomain,
  thread,
  vault,
  voice,
  wallet,
  welding,
  whiteboard,
  world,
  all,
  crafting,
  settings,
  creator,
  federation,
  blackMarket,
  society,
  gallery,
  classroom,
  syncLens,
  uxSuite,
  worldCreator,
  bounties,
  frontier,
  expeditionJournal,
  subWorlds,
  inheritance,
  personas,
  psyops,
  tools,
  savedLens,
  sentinelLens,
  tournamentsLens,
  worldmodelLens,
  meshLens,
  cognitiveReplay,
  forgeLens,
  selfLens,
  understandingLens,
  dxPlatform,
  goddessLens,
  cognitionLens,
  sandboxLens,
  rootLens,
  codeQualityDomain,
  genesisDomain,
  sponsorshipDomain,
  stakingDomain,
  systemDomain,
  standardsDomain,
  registerSensorActions,
  registerProfileActions,
  registerSeasonalActions,
  registerSeasonsActions,
  registerSkillsActions,
  registerWorldsActions,
  registerPresenceActions,
  serviceMarket,
  digitalTwin,
  registerDistrictActions,
  registerCobuildActions,
  registerCompanionActions,
  handoff,
  hub,
  predict,
  dila,
  browserOrgan,
  sentinel,
  traceFabric,
  mcpExecutionBridge,
  incidentEngine,
  researchFrontier,
  opportunityEngine,
  zuko,
  polymarket,
  trading,
  pentester,
  concordia,
  constellation,
  registerCivicBondsLensActions,
  silver,
  aiCost,
  video,
  localBusiness,
  botBuilder,
  tenantBridge,
  smsProvisioning,
  clientStatus,
];
