// server/lib/conkay/build/catalogue.js
//
// What Kay can check, family by family, written for the model that plans a
// build. Each family is: when it applies, the exact props shape its solver
// reads, and a worked example node that compiles and runs (pinned by
// tests/conkay-build-anything.test.js). The planner shows the model the families the
// brief touches plus the always-on basics, so it composes a design graph from
// real solver inputs instead of reaching for a fixed beam or bracket.
//
// Quantities may be unit strings in any unit ("3/4 in", "2 fl oz", "70 °F").
// Constants (strength, density, resistivity, conductivity…) come from the
// material library or carry a source; a missing one is a lookup or a question.
//
// Every family declares `solvers`: the exact registry ids its guide + example
// teach. The twelve original families taught 21 graph-capable solvers
// (2026-12-20 inventory); catalogue-domains.js teaches the rest (135/135
// graph-capable incl. bracket.plate), and DIRECT_CALL_EXCEPTIONS names the
// 33 direct-call solvers — reachable via conkay_design.solve.direct /
// compose checks, never authored as design-graph props. Coverage is pinned at source in
// tests/conkay-catalogue-coverage.test.js — a new solver with no family and
// no named exception fails that pin.

import { CELLS, SALT_NAMES, reachableOps } from "../physics/solvers/science-engines.js";
import { DOMAIN_FAMILIES, DIRECT_CALL_EXCEPTIONS } from "./catalogue-domains.js";

export { DIRECT_CALL_EXCEPTIONS };

const BASE_FAMILIES = [
  {
    id: "parts",
    solvers: ["mass.part", "mass.assembly", "mass.cg", "cost.part", "cost.assembly", "cad.solid-check"],
    exceptions: { "cad.solid-check": "targets extrude/revolve/loft parts and queues the OpenCascade kernel; example board is a box" },
    always: true,
    title: "Parts: geometry, material, mass and cost",
    when: "every physical thing; each part is a node with a shape and a material",
    guide: [
      'Each physical part is { id, kind: "Part", name, material, geometry, position? }. Group parts under an { kind: "Assembly" } node with CONTAINS edges { from: assemblyId, to: partId, type: "CONTAINS" } so the assembly mass adds up.',
      "Shapes and their keys: box { length, width, height }, plate { length, width, thickness }, rod | cylinder | bolt { diameter, length }, round-tube { length, outerDiameter, wall }, rect-tube { length, width, height, wall }, i-beam { length, height, flangeWidth, flangeThickness, webThickness }.",
      'Real shapes beyond blocks: extrude { length, profile: [[a, b], ...] (a closed outline), holes?: [[[a, b], ...] | { circle: { at: [a, b], diameter } }], fillet? } pushed along props.axis (default x) — brackets, rails, custom extrusions, plates with holes; an extruded part can be a frame member (its exact section properties are used). Profile, hole and revolve points need units: every nonzero coordinate is a quantity string in the person\'s units, e.g. a 200x100x6 mm plate is { shape: "extrude", length: "6 mm", profile: [[0, 0], ["200 mm", 0], ["200 mm", "100 mm"], [0, "100 mm"]], holes: [{ circle: { at: ["25 mm", "25 mm"], diameter: "10 mm" } }] } with props.axis "z". A bare nonzero coordinate ([[0, 0], [200, 0], ...]) is rejected, never read as metres; only 0 may stay bare, and metres are written "0.2 m". revolve { outline: [[r, z], ...] from the axis outward then up, wall } — a cup, bowl, bottle, lamp shade, pot (it reports what it holds); or revolve { profile: [[r, z], ...] closed } — a knob, a wheel, a bushing. loft { sections: [{ at, shape: "naca", chord, naca: "2412", twist? } | { at, shape: "rect" | "ellipse", width, height }], skin? } along props.axis — a wing, a blade, a hull, a fuselage.',
      "position { x, y, z } is the part's centre; z is up. A box or plate runs its length along x, its width along y and its height (thickness) along z. A rod, cylinder or tube runs along props.axis: \"x\", \"y\" or \"z\" (z for a vertical post).",
      "Library materials: steel-a36, steel-a992, steel-4140, stainless-304, aluminum-6061-t6, aluminum-5052-h32, aluminum-7075-t6, titanium-ti6al4v, copper-c11000, cast-iron-gray-30, douglas-fir, concrete-30mpa, abs-plastic, pla-plastic, polycarbonate, cfrp, gfrp-quasi-iso, rubber-natural, glass-soda-lime, foam-eps-30.",
      'Anything else is your own material under materials: { "<id>": { label, density: { value, source }, youngsModulus: { value, source }, poisson: { value, source }, yield: { value, source }, costPerKg?: { value, source } } } (a frame needs density, youngsModulus, poisson and yield) — every value with the book, table or datasheet it came from. Never a value without a source.',
    ],
    example: {
      materials: { "red-oak": { label: "Red oak", category: "wood", density: { value: "45 lb/ft^3", source: "USDA Wood Handbook FPL-GTR-282, Table 5-3a" }, costPerKg: { value: "2 USD/kg", source: "example price" } } },
      nodes: [
        { id: "SHELF", kind: "Assembly", name: "shelf" },
        { id: "BOARD", kind: "Part", name: "board", material: "red-oak", position: { x: "1.5 ft", y: 0, z: 0 }, geometry: { shape: "box", length: "3 ft", width: "10 in", height: "3/4 in" } },
      ],
      edges: [{ from: "SHELF", to: "BOARD", type: "CONTAINS" }],
    },
  },
  {
    id: "frame",
    solvers: ["structure.frame"],
    keywords: /\b(?:shelf|shelves|shelving|bracket|stand|frame|truss|rack|table|desk|bench|chair|stool|beam|joist|rafter|post|column|leg|arm|cantilever|span|hold|holds|carry|carries|support|supports|load|weight|kg|lb|lbs|pounds?|kn|n\b|bridge|ladder|deck|pergola|gantry|mount|hanger|hook|crane|cart|trolley)\b/i,
    title: "Load-bearing frames (beams, brackets, shelves, stands, trusses, tables)",
    when: "anything that holds weight or force: check stress in every member and stability",
    guide: [
      "Put props.frameModel on the Assembly. nodes: [{ id, x, y, z }] (lengths). members: [{ id, i, j, part }] where part is a Part node id — its section comes from that part's geometry (box → rectangle width × height, plate → width × thickness, rod/cylinder → solid round, round-tube, rect-tube, i-beam) and its material from the part.",
      'supports: [{ node, fix: "fixed" | "pinned" | ["x","y","z","rx","ry","rz"] }]. A simply supported span holds ["x","y","z","rx"] at one end and ["y","z"] at the other (rx stops it spinning about its own axis).',
      "loadCases: [{ id, nodal: [{ node, F: [Fx, Fy, Fz] }], udl: [{ member, w: [wx, wy, wz] }] }]. z is up, so a weight is F: [0, 0, \"-490 N\"] and a spread load is w: [0, 0, \"-200 N/m\"]. A mass the person states (\"holds 50 kg\") becomes its weight, mass × 9.81 m/s².",
      'factorOfSafety: { value: 2, basis: "the person" } when they give one; otherwise state the factor you use and why in assumptions.',
      "Add buckling: { cases: [\"<case id>\"], requiredFactor: { value: 3, basis: \"…\" } } for slender members in compression (legs, posts, struts).",
    ],
    example: {
      nodes: [
        { id: "SHELF", kind: "Assembly", name: "wall shelf", props: { frameModel: {
          nodes: [{ id: "A", x: 0, y: 0, z: 0 }, { id: "B", x: "0.9 m", y: 0, z: 0 }],
          members: [{ id: "M1", i: "A", j: "B", part: "BOARD" }],
          supports: [{ node: "A", fix: ["x", "y", "z", "rx"] }, { node: "B", fix: ["y", "z"] }],
          loadCases: [{ id: "books", udl: [{ member: "M1", w: [0, 0, "-545 N/m"] }] }],
          factorOfSafety: { value: 2, basis: "the person" },
        } } },
        { id: "BOARD", kind: "Part", name: "board", material: "steel-a36", geometry: { shape: "plate", length: "0.9 m", width: "250 mm", thickness: "5 mm" } },
      ],
      edges: [{ from: "SHELF", to: "BOARD", type: "CONTAINS" }],
    },
  },
  {
    id: "vessel",
    solvers: ["geometry.capacity", "thermal.vessel-cooling"],
    keywords: /\b(?:cup|mug|bowl|glass|tumbler|bottle|jar|vase|pot|planter|bucket|pitcher|jug|kettle|carafe|flask|container|lamp\s*shade|shade|funnel|cone|bell)\b/i,
    title: "Turned shapes and vessels (cups, bowls, bottles, shades, planters)",
    when: "anything round that holds something or is turned on a lathe: real profile, mass, and what it holds",
    guide: [
      "A vessel is a revolve with an outline from the axis outward then up and a wall: { shape: \"revolve\", outline: [[0, 0], [\"40 mm\", 0], [\"42 mm\", \"95 mm\"]], wall: \"3 mm\" }. Its position is the centre of its base; z is up.",
      "What it should hold goes on props.capacity: { min: \"12 fl oz\", source: \"the person\" } — geometry.capacity checks it against the volume to the rim.",
      "A handle is its own part (an extrude of its outline, or a box) placed beside the body.",
      "How fast a hot drink cools and how hot the outside gets: props.cooling { startTemperature, targetTemperature, fill (0..1), lid?, liquid: { density, specificHeat }, ambient: { temperature, conductivity, kinematicViscosity, prandtl } (air), emissivity, wallConductivity (or conductivity on the material), maxOuterTemperature?, minTimeAbove? } — every property with its source (Incropera's tables for water and air).",
    ],
    example: {
      materials: { stoneware: { label: "Stoneware", density: { value: "2.3 g/cm3", source: "CRC Handbook of Chemistry and Physics, ceramics table" } } },
      nodes: [
        { id: "MUG", kind: "Assembly", name: "mug" },
        { id: "BODY", kind: "Part", name: "mug body", material: "stoneware", position: { x: 0, y: 0, z: 0 },
          geometry: { shape: "revolve", outline: [[0, 0], ["40 mm", 0], ["42 mm", "95 mm"]], wall: "4 mm" },
          props: { capacity: { min: "12 fl oz", source: "the person" },
            cooling: { startTemperature: "90 °C", targetTemperature: "60 °C", fill: 0.9,
              liquid: { density: { value: "965 kg/m3", source: "water at 90 °C, Incropera Table A.6" }, specificHeat: { value: "4205 J/(kg·K)", source: "water at 90 °C, Incropera Table A.6" } },
              ambient: { temperature: "22 °C", conductivity: { value: "0.026 W/(m·K)", source: "air at 300 K, Incropera Table A.4" }, kinematicViscosity: { value: "15.89e-6 m^2/s", source: "air at 300 K, Incropera Table A.4" }, prandtl: { value: 0.707, source: "air at 300 K, Incropera Table A.4" } },
              emissivity: { value: 0.9, source: "example ceramic emissivity" }, wallConductivity: { value: "1.5 W/(m·K)", source: "example stoneware conductivity" } } } },
      ],
      edges: [{ from: "MUG", to: "BODY", type: "CONTAINS" }],
    },
  },
  {
    id: "stability",
    solvers: ["stability.tipping"],
    keywords: /\b(?:lamp|stand|shelf\s+unit|bookcase|bookshelf|cabinet|dresser|ladder|stool|chair|table|vase|tall|top[- ]heavy|tip(?:s|ping)?\s+over|tip(?:s|ping)?|topple|fall\s+over|stable|stability|easel|tripod|sign|display|tower|coat\s+rack|plant\s+stand|bottle|glass)\b/i,
    title: "Tipping over (lamps, stands, shelves, bottles, anything that stands)",
    when: "anything free-standing: how far it can lean, and what push knocks it over",
    guide: [
      "props.tipping on the Assembly: { base: \"<the part it stands on>\", masses?: [{ name, mass, at: [x, y, z] }] (things it carries: books, a shade, a drink), tiltRequired?: { value: \"10 deg\", source }, pushes?: [{ name, at: [x, y, z], force: [Fx, Fy, Fz], source }] }. The CG comes from every part's real mass and centroid; the base part's footprint is the support (a box/plate, a revolve, a vertical extrude or rod).",
      "Furniture standards set the tilt and push (e.g. ASTM F2057 for clothing storage units); give them with their source, or what the person wants.",
    ],
    example: {
      nodes: [
        { id: "LAMP", kind: "Assembly", name: "desk lamp", props: { tipping: { base: "BASE", masses: [{ name: "shade", mass: "600 g", at: ["250 mm", 0, "450 mm"] }], tiltRequired: { value: "10 deg", source: "the person" } } } },
        { id: "BASE", kind: "Part", name: "base", material: "steel-a36", position: { x: 0, y: 0, z: "4 mm" }, geometry: { shape: "plate", length: "180 mm", width: "180 mm", thickness: "8 mm" } },
        { id: "POST", kind: "Part", name: "post", material: "aluminum-6061-t6", position: { x: 0, y: 0, z: "233 mm" }, props: { axis: "z" }, geometry: { shape: "round-tube", length: "450 mm", outerDiameter: "12 mm", wall: "1 mm" } },
      ],
      edges: [{ from: "LAMP", to: "BASE", type: "CONTAINS" }, { from: "LAMP", to: "POST", type: "CONTAINS" }],
    },
  },
  {
    id: "wing",
    solvers: ["aero.lifting-line"],
    keywords: /\b(?:wing|wings|plane|airplane|aeroplane|aircraft|glider|drone|uav|rc\s+plane|sailplane|airfoil|aerofoil|lift|fly|flying|hydrofoil|kite)\b/i,
    title: "Wings (planes, gliders, drones, hydrofoils)",
    when: "a lifting surface: lift, drag and whether it carries its weight",
    guide: [
      "A wing is a loft of NACA sections along its span (props.axis \"y\"): sections [{ at, shape: \"naca\", chord, naca: \"2412\", twist? }]. One loft is one half of a symmetric wing unless props.aero.halfSpan is false.",
      "props.aero: { speed, angleOfAttack, air: { density, kinematicViscosity } (with source, e.g. ISA sea level), stallAngle?: { value, source } (from section data), mustLift?: { value: \"500 kg\" or \"4.9 kN\", source } }. Lift by lifting-line theory; drag = induced + skin friction.",
    ],
    example: {
      nodes: [{ id: "W", kind: "Part", name: "wing (half)", material: "aluminum-6061-t6", props: { axis: "y", aero: {
        speed: "35 m/s", angleOfAttack: "5 deg",
        air: { density: { value: "1.225 kg/m3", source: "ISA sea level" }, kinematicViscosity: { value: "1.46e-5 m^2/s", source: "ISA sea level" } },
        stallAngle: { value: "15 deg", source: "Abbott & von Doenhoff, NACA 2412 section data" }, mustLift: { value: "500 kg", source: "the person" },
      } }, geometry: { shape: "loft", skin: "1 mm", sections: [{ at: 0, shape: "naca", chord: "1.6 m", naca: "2412" }, { at: "5 m", shape: "naca", chord: "1.1 m", naca: "2412", twist: -2 }] } }],
    },
  },
  {
    id: "pressure",
    solvers: ["vessel.hoop-stress", "vessel.burst-margin", "vessel.crash-seal-screen"],
    keywords: /\b(?:tank|vessel|cylinder|bottle|boiler|pressure|pressuri[sz]ed|psi|bar|air\s+tank|co2|propane|hydrogen|keg|canister|pipe\s+wall)\b/i,
    title: "Pressure vessels (tanks, bottles, pressurised cylinders)",
    when: "a closed container holding gas or liquid under pressure: hoop stress and burst margin",
    guide: [
      "props.pressureVessel on the shell part: { innerRadius, wallThickness, length, workingPressure, wallStrength?: { lo, hi, source }, crash?: { energyJ } (crash-seal screen; seal integrity after a crash is not computed) }. Wall strength comes from the part's material when it is a library material; otherwise give it with its source.",
    ],
    example: {
      nodes: [{ id: "TANK", kind: "Part", name: "air tank shell", material: "steel-a36", geometry: { shape: "round-tube", length: "500 mm", outerDiameter: "200 mm", wall: "3 mm" },
        props: { pressureVessel: { innerRadius: "97 mm", wallThickness: "3 mm", length: "500 mm", workingPressure: "150 psi", crash: { energyJ: 5000 } } } }],
    },
  },
  {
    id: "flow",
    solvers: ["fluid.pipe-network"],
    keywords: /\b(?:pipe|piping|plumbing|hose|tube|duct|pump|flow|gpm|l\/min|litres?\s+per|water|coolant|irrigation|sprinkler|drain|fountain|aquarium|hydroponic|siphon|faucet|valve)\b/i,
    title: "Fluid flow (pipes, hoses, pumps, plumbing)",
    when: "liquid moving through pipes: flow rates, velocities, pressure losses, a pump's operating point",
    guide: [
      "props.pipeNetwork: { fluid: { density, viscosity, source }, nodes: [{ id, head? (fixed level, a length), demand? (flow out) }], links: [{ id, from, to, type: \"pipe\", diameter, length, roughness?, K?: [{ name, K }] } | { id, from, to, type: \"pump\", points: [{ flow, pressureRise }] (from the pump's datasheet) }], maxVelocity?: { value, source }, minFlow?: [{ link, value, source }] }.",
      "At least one node has a fixed head (a tank level or an outlet at 0 m). Fluid properties and fitting K values need a source (a textbook table).",
    ],
    example: {
      nodes: [{ id: "LOOP", kind: "Part", name: "garden line", props: { pipeNetwork: {
        fluid: { density: "998 kg/m3", viscosity: "1 cP", source: "water at 20 °C, OpenStax University Physics 1, Table 14.1 / 14.4" },
        nodes: [{ id: "TANK", head: "2 m" }, { id: "OUT", head: "0 m" }],
        links: [{ id: "HOSE", from: "TANK", to: "OUT", type: "pipe", diameter: "3/4 in", length: "20 ft", roughness: "0.0015 mm" }],
        minFlow: [{ link: "HOSE", value: "5 gpm", source: "the person" }],
      } } }],
    },
  },
  {
    id: "heat",
    solvers: ["thermal.conduction-1d"],
    keywords: /\b(?:heat|hot|warm|cold|insulat\w*|temperature|°[cf]|degrees|thermal|oven|kiln|freezer|fridge|cooler|wall|enclosure|box|cooking|sous|brew|smoker|burn|cool|cooling|heater)\b/i,
    title: "Heat through a wall or rod (insulation, heaters, enclosures)",
    when: "heat conducting through a layer or a rod: temperatures and heat flow",
    guide: [
      "props.conduction: { length (the thickness heat crosses), conductivity: { value, source } (or the part's material), area?, left: BC, right: BC, generation?, maxTemperature?: { value, source } }.",
      'BC: { type: "T", T } fixed temperature, { type: "q", q } heat flux, { type: "conv", h, Tinf } air or water on that face, { type: "adiabatic" }. Typical h values need a source.',
    ],
    example: {
      nodes: [{ id: "WALL", kind: "Part", name: "cooler wall", props: { conduction: {
        length: "2 in", conductivity: { value: "0.033 W/(m·K)", source: "polystyrene foam, OpenStax University Physics 2, Table 1.5" },
        left: { type: "T", T: "35 °F" }, right: { type: "conv", h: "10 W/m²K", Tinf: "90 °F" },
      } } }],
    },
  },
  {
    id: "electrical",
    solvers: ["electrical.dc-budget"],
    keywords: /\d\s*(?:v|a|w|mah|ah|wh)\b|\b(?:battery|batteries|volt|volts|amp|amps|watt|watts|wire|wiring|led|leds|motor|charger|solar|circuit|power|usb|arduino|raspberry|light|lamp|fan|runtime|run\s+time)\b/i,
    title: "DC power (batteries, wiring, loads, runtime)",
    when: "a battery or supply feeding loads: current, wire voltage drop, runtime",
    guide: [
      "props.dcBudget: { supply: { voltage, maxCurrent?, capacity? (Ah or Wh) }, loads: [{ name, power | current, duty? (0..1) }], wire?: { length (one way), crossSection | awg, resistivity: { value, source } }, maxVoltageDrop?: { value, source }, minRuntime?: { value, source } }.",
      "Loads come from labels or datasheets; the wire's resistivity from a textbook table (copper 1.68e-8 Ω·m is OpenStax University Physics 2, Table 9.1).",
    ],
    example: {
      nodes: [{ id: "PACK", kind: "Part", name: "lamp power", props: { dcBudget: {
        supply: { voltage: "12 V", capacity: "7 Ah" }, loads: [{ name: "LED strip", power: "24 W" }],
        wire: { length: "2 m", awg: 18, resistivity: { value: "1.68e-8 Ω·m", source: "copper, OpenStax University Physics 2, Table 9.1" } },
        maxVoltageDrop: { value: "3 %", source: "common low-voltage practice" }, minRuntime: { value: "3 h", source: "the person" },
      } } }],
    },
  },
  {
    id: "mixture",
    solvers: ["chem.solution"],
    keywords: /\b(?:mix|mixture|solution|recipe|brine|cleaner|soap|fertili[sz]er|dilut\w*|concentration|molar|ppm|oz|ounces?|cups?|tbsp|tsp|gallons?|litres?|liters?|ml|grams?|salt|sugar|bleach|vinegar|alcohol|resin|epoxy|glaze|nutrient|chemical|chemicals|acid|base|ph)\b/i,
    title: "Mixtures and solutions (recipes, cleaners, fertiliser, resin)",
    when: "combining ingredients: mass fractions, concentrations, molarity, total volume",
    guide: [
      "props.solution: { components: [{ name, mass | volume | amount (mol), density?: { value, source }, molarMass?: { value, source } }], targets?: [{ component, metric: \"mass_fraction\" | \"molarity\" | \"mass_concentration\", min?, max?, source }] }.",
      "Volumes need a density to become masses; moles need a molar mass. A safety limit (a dilution on a label, an exposure limit) is a target with its source.",
    ],
    example: {
      nodes: [{ id: "BRINE", kind: "Part", name: "pickling brine", props: { solution: {
        components: [
          { name: "salt", mass: "1 oz", molarMass: { value: "58.44 g/mol", source: "NaCl, OpenStax Chemistry 2e, Appendix" } },
          { name: "water", volume: "1 cup", density: { value: "998 kg/m3", source: "water at 20 °C, OpenStax University Physics 1, Table 14.1" } },
        ],
      } } }],
    },
  },
  {
    id: "combustion",
    solvers: ["chem.equilibrium", "chem.ignition", "chem.flameSpeed"],
    exceptions: { "chem.equilibrium": "Cantera kernel queued / not installed on this host", "chem.ignition": "Cantera kernel queued / not installed on this host", "chem.flameSpeed": "Cantera kernel queued / not installed on this host" },
    keywords: /\b(?:combust\w*|flame|burn\w*|fuel|ignit\w*|propane|methane|natural\s+gas|hydrogen|engine|burner|stove|torch|rocket|equilibrium|adiabatic\s+flame)\b/i,
    title: "Combustion and gas chemistry (needs the Cantera kernel)",
    when: "flames, burners, fuels: equilibrium temperature and products, ignition delay, flame speed",
    guide: [
      'props.chemistry: { op: "equilibrium" | "ignition" | "flameSpeed", mechanism: "gri30.yaml" (natural gas, methane, propane-light) | "h2o2.yaml" (hydrogen), fuel: "CH4:1", oxidizer: "O2:1, N2:3.76", phi, T0, P0 }. Runs only where Cantera is installed; otherwise it is reported as not computed.',
    ],
    example: {
      nodes: [
        { id: "BURNER", kind: "Part", name: "burner flame", props: { chemistry: { op: "equilibrium", mechanism: "gri30.yaml", fuel: "CH4:1", oxidizer: "O2:1, N2:3.76", phi: 1, T0: "300 K", P0: "1 atm" } } },
        { id: "IGN", kind: "Part", name: "ignition", props: { chemistry: { op: "ignition", mechanism: "gri30.yaml", fuel: "CH4:1", oxidizer: "O2:1, N2:3.76", phi: 1, T0: "1200 K", P0: "1 atm" } } },
        { id: "FLAME", kind: "Part", name: "flame speed", props: { chemistry: { op: "flameSpeed", mechanism: "gri30.yaml", fuel: "CH4:1", oxidizer: "O2:1, N2:3.76", phi: 1, T0: "300 K", P0: "1 atm" } } },
      ],
    },
  },
  {
    id: "battery",
    solvers: ["battery.pack"],
    exceptions: { "battery.pack": "PyBaMM run queued / not installed on this host" },
    keywords: /\b(?:batter(?:y|ies)|18650|21700|26650|li-?ion|lithium|lifepo4|lfp|nmc|cells?\s+pack|power\s*bank|e-?bike|scooter|drone|kart)\b/i,
    title: "Battery packs (cell by cell, with the chemistry)",
    when: "a pack is built from cells: how long it runs, how hot the cells get, whether each cell is inside its rating",
    guide: [
      `props.batteryPack: { cell: ${Object.keys(CELLS).map((c) => `"${c}"`).join(" | ")} (${Object.values(CELLS).map((c) => c.label).join("; ")}), series, parallel (whole numbers), power (what the whole pack delivers), ambient: "25 °C", health?: 1 (fraction of new capacity left), minRuntime?: { value, source }, maxTemperature?: { value, source }, heatTransfer?: { value, source } (still air when left out), minVoltage?: { value, source } }.`,
      "Only these cells have published measurements behind them. For another cell use props.dcBudget with its capacity, and say the cell chemistry was not simulated.",
      "Add a fuse, a battery management system and a case as parts: the pack check covers the cells, not a short circuit or a crash.",
    ],
    example: { nodes: [{ id: "PACK", kind: "Part", name: "battery pack", props: { batteryPack: { cell: "lg-m50", series: 10, parallel: 4, power: "350 W", ambient: "25 °C", minRuntime: { value: "1 h", source: "the person" } } } }] },
  },
  {
    id: "water-chemistry",
    solvers: ["chem.water"],
    exceptions: { "chem.water": "PHREEQC run queued / not installed on this host" },
    keywords: /\b(?:ph|hydroponic\w*|aquarium|fish\s+tank|pool|nutrient|fertili[sz]er|limescale|scale|hardness|alkalinity|electrolyte|conductivity|\bec\b|baking\s+soda|water\s+treatment)\b/i,
    title: "Water chemistry (pH, conductivity, scale)",
    when: "salts dissolved in water: its pH and conductivity, and whether anything drops out as scale",
    guide: [
      `props.waterChemistry: { volume, temperature, openToAir?: true, solutes: [{ salt, mass | amount | concentration }], pH?: { min, max, source }, conductivity?: { min, max, source } (numbers in mS/cm), noScale?: true }. salt is one of ${SALT_NAMES.join(", ")}.`,
      "It starts from pure water. Tap water adds its own minerals, which is an assumption to state.",
    ],
    example: { nodes: [{ id: "FEED", kind: "Part", name: "nutrient solution", props: { waterChemistry: { volume: "20 L", temperature: "22 °C", openToAir: true, solutes: [{ salt: "Ca(NO3)2·4H2O", mass: "14 g" }, { salt: "KNO3", mass: "6 g" }, { salt: "KH2PO4", mass: "3 g" }, { salt: "MgSO4·7H2O", mass: "8 g" }], pH: { min: 5, max: 6.5, source: "the person" } } } }] },
  },
  {
    id: "science-engine",
    solvers: ["engine.run"],
    exceptions: { "engine.run": "engine run queued / not installed on this host" },
    keywords: /\b(?:molecul\w*|dock\w*|protein|dna|genom\w*|gene\w*|climate|nuclear|reactor|neutron|optic\w*|lens|laser|antenna|orbit\w*|quantum|plasma|alloy|photonic\w*|seismic|acoustic\w*|solar|photovoltaic|smiles)\b/i,
    title: "Any other science engine",
    when: "the question needs a science engine and no check above covers it",
    get guide() {
      const ops = reachableOps();
      return [
        "props.engineRun: { engine, op, request, limits?: [{ output, min?, max?, source }] }. The request must have exactly the fields listed; a limit names one of the numbers it gives.",
        ops.length ? `Ready here: ${ops.slice(0, 120).map((o) => `${o.engine} ${o.op} ${JSON.stringify(o.request)} gives ${Object.keys(o.result).join(", ")}`).join("; ")}.` : "None of these engines is installed here right now, so do not use this: say what would need checking and that it was not.",
      ];
    },
    example: { nodes: [{ id: "MOLECULE", kind: "Part", name: "solvent", props: { engineRun: { engine: "rdkit", op: "descriptors", request: { smiles: "CCO" }, limits: [{ output: "molWt", max: 100, source: "the person" }] } } }] },
  },
  {
    id: "bolted-joint",
    solvers: ["joint.bolt-shear", "joint.bolt-bearing", "joint.bolt-tearout", "joint.bolt-tension", "joint.bolt-combined", "joint.gross-section", "joint.net-section", "joint.block-shear", "joint.bolt-group-distribution", "joint.slip-critical", "joint.prying-action", "joint.governing-check", "joint.bolt-screening"],
    keywords: /\b(?:bolt|bolts|bolted|screw|screws|fastener|fasteners|joint|flange)\b/i,
    title: "Bolted joints (shear, bearing, tearout, tension, fatigue)",
    when: "parts joined by bolts: every failure mode, not just shear",
    guide: [
      "A Joint node CONTAINS Bolt (and Plate) children; loadCases carry shear/tension forces with units. Bolt geometry.diameter and material ultimate drive capacity; props.shearPlanes, props.threadsExcluded, props.edgeDistance/holeDiameter (tearout), props.stressArea (tension). Missing props are reported not computed naming the field — never defaulted.",
      "Fatigue: props.fatigueCategory (A-E'), props.fatigueCycles, props.fatigueStressRange with units on the joint.",
      "Every AISC limit state runs off the same Joint/Bolt/Plate shape: shear, bearing, tearout, tension (Bolt props.stressArea m², not derived), combined shear+tension, gross-section (Plate props.grossArea m²), net-section (props.netAreaEffective / holePattern + shearLagFactor), block-shear (props.blockShearPath), bolt-group (props.eccentricity + loadVector), slip-critical (props.fayingSurface (A, B or C), props.holeType, props.pretension (N)), prying (props.flangeThickness, props.tStubA/B, props.tributaryWidth). joint.governing-check aggregates them (props.kind picks the limit-state set); a blocked limit state never reads as ok. props.joint.boltScreen { joints: [{ …same fields… }] } plus the literal marker \"joint.boltScreen\": true screens a list of joints through the same solvers. SI numbers for areas/distances in props; loads are quantities with units.",
    ],
    example: {
      nodes: [
        { id: "J1", kind: "Joint", name: "bracket joint", props: { shearPlanes: 1, threadsExcluded: false, edgeDistance: 0.04, holeDiameter: 0.011,
          grossArea: 0.001, netAreaEffective: 0.0008, shearLagFactor: 1, edgeDistancePerpendicular: 0.05,
          fayingSurface: "A", holeType: "standard", pretension: 70000, eccentricity: { x: "50 mm", y: 0 }, loadVector: { x: 5000, y: 0 },
          holePattern: [{ x: "40 mm", y: "50 mm" }, { x: "120 mm", y: "50 mm" }], flangeThickness: "12 mm", tStubA: "30 mm", tStubB: "40 mm", tributaryWidth: "100 mm",
          "joint.boltScreen": true,
          joint: { boltScreen: { joints: [{ id: "screen-1", load: { shearForceN: 2000, axialForceN: 0, momentNm: 0 },
            geometry: { edgeDistance: 0.03, holeDiameter: 0.011, shearPlanes: 1, threadsExcluded: false, holePattern: [{ x: 0, y: 0 }, { x: 0.04, y: 0 }] },
            bolts: [{ id: "b1", diameter: 0.01, stressArea: 58e-6, material: { id: "astm-a325", ultimatePa: 600e6 } }, { id: "b2", diameter: 0.01, stressArea: 58e-6, material: { id: "astm-a325", ultimatePa: 600e6 } }],
            plates: [{ id: "p1", thickness: 0.008, width: 0.06, material: { id: "a36", ultimatePa: 400e6, yieldPa: 250e6 } }] }] } } } },
        { id: "P1", kind: "Plate", name: "plate", material: "steel-a36", geometry: { shape: "plate", length: "200 mm", width: "100 mm", thickness: "10 mm" }, props: { grossArea: 0.001, netAreaEffective: 0.0008 } },
        { id: "B1", kind: "Bolt", name: "M10 bolt", material: "astm-a325", geometry: { shape: "bolt", diameter: "10 mm", length: "40 mm" }, props: { stressArea: 58e-6 } },
        { id: "B2", kind: "Bolt", name: "M10 bolt", material: "astm-a325", geometry: { shape: "bolt", diameter: "10 mm", length: "40 mm" }, props: { stressArea: 58e-6 } },
      ],
      edges: [{ from: "J1", to: "P1", type: "CONTAINS" }, { from: "J1", to: "B1", type: "CONTAINS" }, { from: "J1", to: "B2", type: "CONTAINS" }],
      loadCases: [{ id: "LC1", loads: [{ target: "J1", shear: "5 kN", tension: "3 kN" }] }],
    },
  },
];

export const FAMILIES = Object.freeze([...BASE_FAMILIES, ...DOMAIN_FAMILIES]);

/** Every solver id a catalogue family teaches the planner to author. */
export function taughtSolverIds() {
  return FAMILIES.flatMap((f) => f.solvers || []);
}


/** The families a brief touches, basics first. Text is the brief plus any answers. */
export function selectFamilies(text) {
  const t = String(text || "");
  const picked = FAMILIES.filter((f) => f.always || f.keywords?.test(t));
  // A physical thing that holds nothing and moves nothing still gets a frame
  // check when it is a structure word; if nothing but parts matched, offer the
  // frame family too so a load stated later has somewhere to go.
  if (picked.length === 1) picked.push(FAMILIES.find((f) => f.id === "frame"));
  return picked;
}

/** The catalogue text the planner shows the model. */
export function catalogueText(families) {
  return families.map((f) => [
    `## ${f.title}`,
    `Use when: ${f.when}.`,
    ...(f.solvers?.length ? [`Solvers this teaches: ${f.solvers.join(", ")}.`] : []),
    ...f.guide.map((g) => `- ${g}`),
    `Example: ${JSON.stringify(f.example)}`,
  ].join("\n")).join("\n\n");
}
