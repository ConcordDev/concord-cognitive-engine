// server/lib/conkay/build/catalogue-domains.js
//
// Domain catalogue families: the graph solvers the original twelve families
// did not teach (113 at the 2026-12-20 inventory: 134 graph-capable solvers
// counted via index.js, 21 taught; bracket.plate then registered only via
// the domain file, making the lens surface 168 — now registered in
// index.js and taught here, so graph-capable is 135 and taught is 135). Each family declares `solvers` — the exact registry ids its
// guide + example teach the planner to author — so coverage is counted at
// source (tests/conkay-catalogue-coverage.test.js), never asserted in prose.
//
// Props discipline for these families: most of these solvers read raw SI
// numbers from props (m, kg, rad, Pa, N, s — the field names say so where
// they can: lengthM, massKg, torqueNm). They are NOT unit-normalised like
// frameModel/pressureVessel/chemistry, so the planner must convert the
// person's units to SI itself and say so in assumptions. A quantity string
// in one of these props reaches the solver as a string and does not compute.
// Missing fields are NOT_COMPUTED naming the field — never defaulted, and
// the planner must never invent a datasheet value to fill one.
//
// `exceptions` on a family names declared solvers whose example cannot
// compute on this host/shape (external kernel, recorded run, CAD body):
// the props are still taught, the example still targets the solver, and
// the pin asserts it stays NOT_COMPUTED for the named reason class.

const NS = 'Namespace props are nested (props.gait.slope, props.electrical.motorThermal) AND carry the literal marker key ("gait.slope": true) so solver targeting sees the node — both, exactly as the example shows.';
const SI = "These props are raw SI numbers (m, kg, rad, Pa, N, s), not quantity strings: convert the person's units yourself and state the conversion in assumptions. A missing field is reported NOT_COMPUTED naming it — ask or look it up, never invent it.";

const ROBOT_TREE = { links: [
  { id: "base", parent: null, jointType: "fixed", axis: [1, 0, 0], origin: [0, 0, 0.9], mass: 20, com: [0, 0, 0.1], inertia: { Ixx: 1, Iyy: 1, Izz: 0.5, Ixy: 0, Ixz: 0, Iyz: 0 } },
  { id: "thigh", parent: "base", jointType: "revolute", axis: [1, 0, 0], origin: [0, 0.1, 0], mass: 6, com: [0, 0, -0.2], inertia: { Ixx: 0.1, Iyy: 0.1, Izz: 0.02, Ixy: 0, Ixz: 0, Iyz: 0 } },
], gravity: [0, 0, -9.80665] };

export const DOMAIN_FAMILIES = [
  {
    id: "robotics",
    keywords: /\b(?:robot|robotic|humanoid|gait|biped|legged|exoskeleton|prosthetic|limb|joint\s+torque|actuator|servo|walking|footstep|capture\s+point|zmp|inverse\s+kinematics|forward\s+kinematics|dynamics|impedance|balance|push\s+recovery|slope\s+walking)\b/i,
    title: "Robotics: limbs, gait, dynamics, actuation (humanoids, legs, arms)",
    when: "a robot or articulated mechanism: joint torques, balance, footsteps, range of motion, actuator heating",
    solvers: ["robotics.limb-torque", "robotics.walk-balance", "dynamics.inverse", "actuation.static-torque",
      "actuation.joint-torque", "stability.dynamic", "gait.footstep-plan", "kinematics.inverse-leg",
      "kinematics.range-check", "kinematics.self-collision-2d", "gait.preview-control", "actuation.thermal-budget",
      "dynamics.forward", "gait.footstep-sequence-plan", "gait.capture-point-reachability", "gait.swing-collision-check",
      "stability.push-recovery", "humanoid.step-pipeline", "robotics.impedance-controller", "gait.slope-walking",
      "dynamics.full-body-rnea", "dynamics.parameter-id", "stability.pressure-distribution"],
    guide: [
      SI, NS,
      'Screening first: a Limb/Actuator/Joint node with props.limb { length (m), massKg, comFraction?, angleFromVertical (rad), payloadKg?, ratedTorqueNm? + source } (robotics.limb-torque); an Assembly with props.walk { stanceWidth, footWidth, massKg } in metres/kg (robotics.walk-balance). An Actuator with props.holding { assembly: "<assembly id>", lever: { value (m), state }, share?, excludeBelow? } (carried mass from that the assembly mass.budget) and props.actuator { ratedTorqueNm, peakTorqueNm, source } (actuation.static-torque; ratings from the datasheet, cited).',
      'Articulated dynamics: props.articulatedBody { gravity?, tree: { links: [{ id, parent, jointType: "revolute", axis: ["x"|"y"|"z"], origin: [x,y,z], mass, com: [x,y,z], inertia: { Ixx, Iyy, Izz, Ixy, Ixz, Iyz } }] }, pose: { q: [rad per revolute link] } } (dynamics.inverse). The same tree feeds props.actuation.torqueScreen { tree, pose: [rad per revolute link], qdot: [rad/s…], actuatorSpec: { linkId: { torqueContinuous, torquePeak, speedMax, source } } }, props.dynamics.fullBody { tree, q: [rad…], qdot, qddot, torqueLimitNm? } and props.dynamics.forwardDeps { tree, dt, steps, qInit, qdotInit?, tau: [[N·m…]…], integrator? }.',
      'Balance/gait namespaces on any node: props.stability.dynamic { mass, comTrajectory: [{ p, v, a }], contacts: [{ aabb: { minX, maxX, minY, maxY, normal } }], frictionCoeff? }; props.gait.preview { zmpTrajectory: [{ t, p: [x,y] }], comInit: { x, y, vx, vy }, samplePeriod, comHeight, previewHorizonS }; props.gait.footstepSequence { steps: [{ foot, targetFootPos, supportFootPos, durationS }], startCom: { p, v }, comHeight, samplePeriod }; props.gait.capturePointReach { icpPos, icpVel, comHeight, stepDuration, stepLandingPos, supportPatch: { x, y, halfX, halfY } }; props.stability.pushRecovery { comMass, comPos, comVel, comHeight, pushImpulseNs, maxStepLengthM, supportPatch }; props.stability.pressure { footPatch: { x, y, halfX, halfY }, totalNormalForceN, comPos, coP? | comAccel? }; props.gait.slope { comHeight, footLengthM, frictionCoefficient, slopeDeg?, comOffsetFromAnkleM? }.',
      'Kinematics namespaces: props.kinematics.legIK { hipPos: [x,y,z], L1, L2, L3 (thigh/shin/foot m), targetFootPos: [x,y,z], footOrientationDeg? }; props.kinematics.rangeCheck { joints: [{ linkId: q | { q, qdot } }…frames], limits: { linkId: { min, max, maxSpeedRadps? } } } (rad); props.kinematics.selfCollision { bodies: [{ id, parent, axis, origin, length, radius, q }], worldFrame: [{ id, positionW, rotationW }] }; props.gait.swingCollision { swingFootTrajectory: [{ t, pos: [x,y,z] }], stanceLegBodies: [{ id, endA, endB, radius }], minClearanceM? }.',
      'Whole-step and control: props.gait.footstepPlan { robotTree, jointLimits: { linkId: { minRad, maxRad } }, contacts, startCom, targetFootPos, swingFoot, supportFoot, stepDuration? }; props.humanoid.stepPipeline { leg: { hipPos, L1, L2, L3 }, robotTree, planArgs, jointLimits?, actuatorSpecs?, battery? } (any stage not computed propagates, never a silent ok); props.robotics.impedance { q, linkOriginLocal, linkAxis, linkLengthM, xDesired, gains per axis kp (N/m) / kd (N·s/m) / mass / maxTorque — no Jacobian, no answer }; props.actuation.thermal { frames: [{ t, joints: { linkId: { tau, omega } } }], actuatorMap: { linkId: { Kt, R, tau_th, R_th, T_maxK, T_ambK } } } (datasheet values, cited); props.dynamics.parameterId { samples: [{ q, qddot, tau }] } identifies m·a and Izz + m·a² only — m, a, Izz are not separately observable.',
    ],
    example: {
      nodes: [
        { id: "BOT", kind: "Assembly", name: "biped", props: {
          walk: { stanceWidth: 0.2, footWidth: 0.12, massKg: 40 }, massBudget: true,
          "stability.dynamic": true, "stability.pushRecovery": true, "stability.pressure": true,
          stability: {
            dynamic: { mass: 40, comTrajectory: [{ p: [0, 0, 0.9], v: [0, 0, 0], a: [0, 0, 0] }], contacts: [{ aabb: { minX: -0.12, maxX: 0.12, minY: -0.07, maxY: 0.07, normal: [0, 0, 1] } }], frictionCoeff: 0.6 },
            pushRecovery: { comMass: 40, comPos: [0, 0, 0.9], comVel: [0, 0, 0], comHeight: 0.9, pushImpulseNs: 20, maxStepLengthM: 0.35, supportPatch: { x: 0, y: 0, halfX: 0.12, halfY: 0.07 } },
            pressure: { footPatch: { x: 0, y: 0, halfX: 0.12, halfY: 0.07 }, totalNormalForceN: 392.4, comPos: [0.02, 0, 0.9], coP: [0.02, 0] },
          },
          "gait.preview": true, "gait.footstepSequence": true, "gait.capturePointReach": true, "gait.slope": true, "gait.swingCollision": true,
          gait: {
            preview: { zmpTrajectory: [{ t: 0, p: [0, 0] }, { t: 1, p: [0.1, 0] }], comInit: { x: 0, y: 0, vx: 0, vy: 0 }, samplePeriod: 0.05, comHeight: 0.9, previewHorizonS: 1 },
            footstepSequence: { steps: [{ foot: "L", targetFootPos: [0.25, 0.1, 0], supportFootPos: [0, -0.1, 0], durationS: 0.8 }], startCom: { p: [0, 0, 0.9], v: [0, 0, 0] }, comHeight: 0.9, samplePeriod: 0.05 },
            capturePointReach: { icpPos: [0, 0], icpVel: [0.2, 0], comHeight: 0.9, stepDuration: 0.5, stepLandingPos: [0.19, 0, 0], supportPatch: { x: 0, y: 0, halfX: 0.12, halfY: 0.07 } },
            slope: { comHeight: 0.9, footLengthM: 0.24, frictionCoefficient: 0.6, slopeDeg: 5, comOffsetFromAnkleM: 0.02 },
            swingCollision: { swingFootTrajectory: [{ t: 0, pos: [0, 0.15, 0.1] }, { t: 0.4, pos: [0.2, 0.15, 0.15] }], stanceLegBodies: [{ id: "stance", endA: [0, -0.1, 0], endB: [0, -0.1, 0.9], radius: 0.06 }], minClearanceM: 0.02 },
          },
          "kinematics.legIK": true, "kinematics.rangeCheck": true, "kinematics.selfCollision": true,
          kinematics: {
            legIK: { hipPos: [0, 0, 0.9], L1: 0.45, L2: 0.45, L3: 0.1, targetFootPos: [0.1, 0, 0.05] },
            rangeCheck: { joints: [{ hip: 0.2, knee: -0.4 }], limits: { hip: { min: -1.5, max: 1.5 }, knee: { min: -2.2, max: 0 } } },
            selfCollision: { bodies: [{ id: "thigh", parent: null, axis: [1, 0, 0], origin: [0, 0, 0.9], length: 0.45, radius: 0.06, q: 0 }, { id: "shin", parent: "thigh", axis: [1, 0, 0], origin: [0, 0, 0.45], length: 0.45, radius: 0.05, q: 0 }],
              worldFrame: [{ id: "thigh", positionW: [0, 0, 0.9], rotationW: [1, 0, 0, 0, 1, 0, 0, 0, 1] }, { id: "shin", positionW: [0, 0, 0.45], rotationW: [1, 0, 0, 0, 1, 0, 0, 0, 1] }] },
          },
          "dynamics.parameterId": true, "dynamics.fullBody": true, "dynamics.forwardDeps": true,
          dynamics: {
            parameterId: { samples: [{ q: 0, qddot: 0.5, tau: 1.2 }, { q: 0.5, qddot: -0.3, tau: 0.4 }, { q: 1, qddot: 0.8, tau: 1.6 }] },
            fullBody: { tree: ROBOT_TREE, q: [0.3], qdot: [0], qddot: [0], torqueLimitNm: 120 },
            forwardDeps: { tree: ROBOT_TREE, dt: 0.01, steps: 10, qInit: [0.3], qdotInit: [0], tau: [[5], [5]] },
          },
          "actuation.thermal": true, "actuation.torqueScreen": true,
          actuation: {
            thermal: { frames: [{ t: 0, joints: { hip: { tau: 20, omega: 0.5 } } }, { t: 1, joints: { hip: { tau: 25, omega: 0.5 } } }],
              actuatorMap: { hip: { Kt: 0.1, R: 0.5, tau_th: 300, R_th: 1.5, T_maxK: 393, T_ambK: 298 } } },
            torqueScreen: { tree: ROBOT_TREE, pose: [0.3], qdot: [0], actuatorSpec: { thigh: { torqueContinuous: 80, torquePeak: 160, speedMax: 3, source: "example datasheet" } } },
          },
          articulatedBody: { tree: ROBOT_TREE, pose: { q: [0.3] } },
          "robotics.impedance": true,
          robotics: { impedance: { q: [0.3], linkOriginLocal: [[0, 0, 0.9]], linkAxis: [[1, 0, 0]], linkLengthM: [0.45], xDesired: [0.1, 0.1, 0.5], kp: 500, kd: 40, effectiveMassKg: 6, maxTorqueNm: 120 } },
        } },
        { id: "LEG", kind: "Limb", name: "leg", position: { x: 0, y: "0.1 m", z: "0.45 m" }, props: { mass: 6, massState: { state: "estimated", method: "example estimate", uncertainty: { pct: 20 } }, limb: { length: 0.9, massKg: 6, comFraction: 0.45, angleFromVertical: 0.3, payloadKg: 0, ratedTorqueNm: 120 } } },
        { id: "HIP", kind: "Actuator", name: "hip actuator", position: { x: 0, y: "0.1 m", z: "0.9 m" }, props: { mass: 4, massState: { state: "estimated", method: "example estimate", uncertainty: { pct: 20 } }, holding: { assembly: "BOT", lever: { value: 0.3, state: "stated" }, share: 0.5 }, actuator: { ratedTorqueNm: 60, peakTorqueNm: 120, source: "example datasheet" } } },
      ],
      edges: [{ from: "BOT", to: "LEG", type: "CONTAINS" }, { from: "BOT", to: "HIP", type: "CONTAINS" }],
    },
    exceptions: {
      "actuation.joint-torque": "graph run returns a frames array the registry envelope cannot wrap (ERROR); props taught in guide, adapter defect reported",
      "gait.footstep-plan": "example carries no footstepPlan robotTree; props taught in guide",
      "humanoid.step-pipeline": "example carries no stepPipeline leg/tree; props taught in guide",
    },
  },
  {
    id: "aero-vehicle",
    keywords: /\b(?:drag|aerodynamic|aero|cd\b|cfd|wind\s+tunnel|frontal\s+area|streamline|kamm|spoiler|downforce)\b/i,
    title: "Vehicle aerodynamics (drag build-up, shape, recorded CFD/LBM)",
    when: "a vehicle body's drag: calibrated build-up first, CFD only as a recorded external run",
    solvers: ["aero.drag-buildup", "aero.shape", "aero.cfd", "aero.lbm"],
    guide: [
      SI,
      'On the vehicle Assembly: props.vehicle.dragCoefficientFrom: "aero.drag-buildup" makes aero.drag-buildup + aero.shape run on the CAD body solid (cad.body geometry + props.vehicle.packaging); the Cd is a calibrated build-up range, not CFD and not a wind-tunnel value. Without the body/packaging they are NOT_COMPUTED naming what is missing.',
      'props.vehicle.cfd: "aero.cfd" (recorded OpenFOAM run) or "aero.lbm" (recorded OpenLB run) selects the recorded-run solver for that body; these read a recorded run on the cad.body STEP and are NOT_COMPUTED until that run exists and settles — never state a CFD Cd the run did not produce. Regime: incompressible, zero yaw, body without wheels.',
      "A stated Cd instead: props.vehicle.dragCoefficient + dragCoefficientSource, props.vehicle.frontalArea (m²) + frontalAreaSource — sourced values only.",
    ],
    example: {
      nodes: [{ id: "CAR", kind: "Assembly", name: "car", props: { vehicle: { dragCoefficientFrom: "aero.drag-buildup", cfd: "aero.cfd" } } },
        { id: "CAR2", kind: "Assembly", name: "car (lbm)", props: { vehicle: { cfd: "aero.lbm" } } }],
    },
    exceptions: {
      "aero.drag-buildup": "needs the cad.body solid + packaging; example has neither",
      "aero.shape": "needs the cad.body solid + packaging; example has neither",
      "aero.cfd": "recorded OpenFOAM run on the cad.body STEP; no run recorded for the example",
      "aero.lbm": "recorded OpenLB run on the cad.body STEP; no run recorded for the example",
    },
  },

  {
    id: "vehicle-performance",
    keywords: /\b(?:car|vehicle|top\s+speed|gearing|gear\s+ratio|final\s+drive|tyre|tire|axle\s+load|wheelbase|chassis|powertrain|redline|road\s+load|rolling\s+resistance|ev\b|electric\s+car|traction\s+battery)\b/i,
    title: "Vehicle performance (top speed, gearing, tyres, axle loads, chassis)",
    when: "a car/vehicle: how fast, geared how, on what tyres, carrying what axle loads",
    solvers: ["vehicle.top-speed", "vehicle.required-power", "vehicle.axle-loads", "vehicle.gearing",
      "tire.speed-rating", "tire.load-index", "vehicle.traction-battery", "vehicle.chassis-screen",
      "vehicle.acceptance", "assembly.vehicle"],
    guide: [
      SI,
      'The vehicle is an Assembly with props.vehicle { dragCoefficient + dragCoefficientSource, frontalArea (m²) + frontalAreaSource (or frontalAreaFrom: "<body node id>"), rollingResistance, drivelineEfficiency (≤1), airDensity?, frontAxleX, rearAxleX (m, x rearward), gearRatios: [..], finalDrive + finalDriveSource, tireRadius (m), speedLimiter?: { setKmh, basis }, fuelType?: "electric", acceptance?: true }. Mass comes from the contained parts; power from contained Actuator nodes with props.maxPower (W), props.redlineRpm, props.peakPowerRpm. Top speed is a model output, never a validated claim.',
      'vehicle.required-power runs only when the design carries a requirement { of: { solver: "vehicle.top-speed", target: "<vehicle id>", output: "topSpeed" }, min: <m/s> } — state the required speed as that requirement, not in prose.',
      'Tyres are Tire nodes contained by the vehicle with props.speedRating ("V", "Y", … ISO speed symbol) and props.loadIndex (number), props.axle: "front"|"rear"; "(Y)"/"ZR" above their table speed need props.tireMaxSpeedKmh + props.tireMaxSpeedSource from the manufacturer.',
      'Electric: props.vehicle.fuelType "electric", a node with props.battery { series, parallel, cell: { nominalV, maxV, minV, maxContinuousA, dcResistanceOhm, massKg, source } } and the motor as an Actuator with props.component naming a component-library motor (vehicle.traction-battery; range is an upper bound).',
      'Chassis: Beam nodes with props.role "rail" contained by the vehicle (vehicle.chassis-screen, simply supported over the wheelbase; props.vehicle.chassisLoadFactor?). vehicle.acceptance gates on props.vehicle.acceptance: true or any props.critical component. assembly.vehicle needs props.vehicle.packaging (the packaging layout — see vehicle-package).',
    ],
    example: {
      nodes: [
        { id: "CAR", kind: "Assembly", name: "car", props: { vehicle: {
          dragCoefficient: 0.32, dragCoefficientSource: "example stated Cd", frontalArea: 2.2, frontalAreaSource: "example stated area",
          rollingResistance: 0.01, drivelineEfficiency: 0.9, frontAxleX: 0, rearAxleX: 2.7,
          gearRatios: [3.6, 2.1, 1.4, 1.0, 0.8], finalDrive: 3.9, finalDriveSource: "example", tireRadius: 0.33, acceptance: true } } },
        { id: "BODY", kind: "Part", name: "body", material: "steel-a36", position: { x: "1.35 m", y: 0, z: "0.5 m" }, geometry: { shape: "box", length: "4.4 m", width: "1.8 m", height: "0.6 m" } },
        { id: "ENGINE", kind: "Actuator", name: "engine", material: "steel-a36", position: { x: "0.4 m", y: 0, z: "0.5 m" }, geometry: { shape: "box", length: "0.8 m", width: "0.6 m", height: "0.6 m" }, props: { maxPower: 150000, redlineRpm: 6500, peakPowerRpm: 6000 } },
        { id: "TIREFL", kind: "Tire", name: "front tyre", material: "rubber-natural", position: { x: 0, y: "-0.8 m", z: "0.33 m" }, geometry: { shape: "cylinder", diameter: "0.66 m", length: "0.25 m" }, props: { axis: "y", speedRating: "V", loadIndex: 94, axle: "front" } },
        { id: "TIRERR", kind: "Tire", name: "rear tyre", material: "rubber-natural", position: { x: "2.7 m", y: "-0.8 m", z: "0.33 m" }, geometry: { shape: "cylinder", diameter: "0.66 m", length: "0.25 m" }, props: { axis: "y", speedRating: "V", loadIndex: 94, axle: "rear" } },
      ],
      edges: [{ from: "CAR", to: "BODY", type: "CONTAINS" }, { from: "CAR", to: "ENGINE", type: "CONTAINS" },
        { from: "CAR", to: "TIREFL", type: "CONTAINS" }, { from: "CAR", to: "TIRERR", type: "CONTAINS" }],
      requirements: [{ id: "REQ-TOP", label: "top speed at least 50 m/s", of: { solver: "vehicle.top-speed", target: "CAR", output: "topSpeed" }, min: "50 m/s" }],
    },
    exceptions: {
      "vehicle.traction-battery": "needs fuelType electric + component-library motor + battery cell datasheet; example is a combustion car",
      "vehicle.chassis-screen": "example has no Beam rail nodes; props taught in guide",
      "assembly.vehicle": "needs props.vehicle.packaging layout; see vehicle-package",
    },
  },
  {
    id: "vehicle-package",
    keywords: /\b(?:packaging|occupant|seat|seating|headroom|legroom|cabin|interior|tub|monocoque|general\s+arrangement|ga\s+drawing|mass\s+budget|mass\s+breakdown|kerb|curb\s+weight|ergonomic|h-point|interference)\b/i,
    title: "Vehicle package and mass (occupants, seats, tub, drawings, mass budget)",
    when: "whether people and parts fit inside the vehicle, what it weighs by state, and its GA drawing",
    solvers: ["package.seat-count", "package.tub-fit", "package.occupant-fit", "package.interference",
      "drawing.ga", "drawing.ga-assembly", "mass.budget", "mass.breakdown"],
    guide: [
      SI,
      'Seats are Seat nodes contained by the vehicle Assembly (package.seat-count). Mass: props.massBudget: true on an Assembly, parts carrying props.mass (kg) + props.massState { state: "sourced"|"estimated"|"computed"|"placeholder", …its evidence fields }, or props.battery { series, parallel, cell: { massKg } }; unknown masses are listed, never zeroed (mass.budget). mass.breakdown is the same roll-up by state on a props.vehicle Assembly — a placeholder mass is never presented as real.',
      'Packaging solvers (package.occupant-fit, package.interference, package.tub-fit, drawing.ga, assembly.vehicle) read props.vehicle.packaging — the solved packaging layout (bodyShell, occupant/seat envelopes, tub openings) produced by the car-layout compiler, not a hand-written props block. Author the vehicle, seats and components; if packaging is absent these are NOT_COMPUTED and that gap is reported, not filled with invented envelopes. Tub parts carry props.role "tub" + props.tubBox; openings props.tubOpenings.',
      'drawing.ga-assembly: an Assembly with props.drawing { number?, title? } over contained parts with mass states — exact box projection + BOM; the CG check passes only with a closed mass budget.',
    ],
    example: {
      nodes: [
        { id: "CAR", kind: "Assembly", name: "car", props: { vehicle: { frontAxleX: 0, rearAxleX: 2.7 }, massBudget: true, drawing: { number: "GA-001", title: "example GA" }, stability: { contacts: ["SEAT1", "SEAT2"] } } },
        { id: "SEAT1", kind: "Seat", name: "driver seat", position: { x: "1.2 m", y: "-0.35 m", z: "0.4 m" }, geometry: { shape: "box", length: "0.55 m", width: "0.55 m", height: "0.9 m" }, props: { mass: 18, massState: { state: "estimated", method: "example estimate", uncertainty: { pct: 20 } } } },
        { id: "SEAT2", kind: "Seat", name: "passenger seat", position: { x: "1.2 m", y: "0.35 m", z: "0.4 m" }, geometry: { shape: "box", length: "0.55 m", width: "0.55 m", height: "0.9 m" }, props: { mass: 18, massState: { state: "estimated", method: "example estimate", uncertainty: { pct: 20 } } } },
      ],
      edges: [{ from: "CAR", to: "SEAT1", type: "CONTAINS" }, { from: "CAR", to: "SEAT2", type: "CONTAINS" }],
    },
    exceptions: {
      "package.tub-fit": "needs props.vehicle.packaging.bodyShell + tub parts from the car-layout compiler",
      "package.occupant-fit": "needs props.vehicle.packaging from the car-layout compiler",
      "package.interference": "needs props.vehicle.packaging from the car-layout compiler",
      "drawing.ga": "needs props.vehicle.packaging.bodyShell + cad.body STEP",
    },
  },

  {
    id: "structural-members",
    keywords: /\b(?:i-beam|column|buckling|euler|fea|finite\s+element|von\s+mises|crush|crash|hardpoint|tube\s+bending|cantilever\s+tube|bone\s+stress|solid\s+stress|step\s+file)\b/i,
    title: "Structural members (beam FEA, buckling, tube bending, crush, solid FEA)",
    when: "a single member or solid checked directly: bending, buckling, crush energy, 3-D stress",
    solvers: ["beam.fea", "beam.euler-buckling", "bracket.plate", "structural.tube-bending", "structure.crush-paths",
      "structure.hardpoints", "fea.solid3d", "fea.bone-stance-stress"],
    guide: [
      SI,
      'A Beam node with i-beam geometry + material + props.support ("simply-supported"|"cantilever"|"fixed") and loadCases [{ id, loads: [{ target: "<beam id>", pointLoad: "10 kN", compression: "50 kN" }] }] (loads are quantities with units): pointLoad runs beam.fea (direct-stiffness, hand-checked), compression runs beam.euler-buckling (props.kFactor? else from support; no safety factor applied — state the required factor as a requirement).',
      'A Plate node (plate geometry + material) with loadCases [{ id, loads: [{ target: "<plate id>", pointLoad: <newtons, raw SI number> }] }] runs bracket.plate: cantilever plate bending screened as a beam (σ = Mc/I, δ = PL³/3EI hand-checked); props.support must be "cantilever" (the default). The vertical leg of an L-bracket is geometry only, not in this check.',
      'A Beam with rect-tube geometry + props.bending { tipMassFrom: "<node id>", rootAt (m along axis), factorOfSafety: { value, state }, dynamicFactor? } (tip node carries props.mass kg + massState + position) runs structural.tube-bending (cantilever σ = M/S vs Fy/FS); the tip mass is read from that node, never restated.',
      'structure.crush-paths / structure.hardpoints read a vehicle tub frameModel (members with rect-tube parts carrying props.tubBox; frame nodes named FA.L/FA.R/RA.L/RA.R) — screening only, not a crash test; unpublished suspension coordinates are never invented.',
      'fea.solid3d: props.fea { step: "<path to STEP with one solid>", material: { E, nu, source }, supports: [{ bbox: [x0,y0,z0,x1,y1,z1], dofs? }], loads: [{ bbox, force: [Fx,Fy,Fz] }], mesh: { size }, allowableStress?: { value, source }, displacementLimit?: { value, source } } in consistent units (mm/N/MPa). It queues a CalculiX kernel: first run NOT_COMPUTED "kernel run pending", and with no stated criterion a solved field is WARN, never PASS.',
      'props.fea.boneStance { bone dimensions + body mass + allowable } is the axial-stance adapter over fea.solid3d for a humanoid bone — axial capacity only, missing inputs named, nothing defaulted.',
    ],
    example: {
      nodes: [
        { id: "BEAM1", kind: "Beam", name: "floor beam", material: "steel-a992", props: { support: "simply-supported" },
          geometry: { shape: "i-beam", length: "3 m", height: "300 mm", flangeWidth: "150 mm", flangeThickness: "15 mm", webThickness: "9 mm" } },
        { id: "TUBE1", kind: "Beam", name: "cantilever tube", material: "aluminum-6061-t6", position: { x: "0.5 m", y: 0, z: "1 m" },
          props: { bending: { tipMassFrom: "TIP", rootAt: 0, factorOfSafety: { value: 2, state: "design rule" } } },
          geometry: { shape: "rect-tube", length: "1 m", width: "50 mm", height: "50 mm", wall: "3 mm" } },
        { id: "TIP", kind: "Part", name: "tip mass", material: "steel-a36", position: { x: "1 m", y: 0, z: "1 m" }, geometry: { shape: "box", length: "100 mm", width: "100 mm", height: "100 mm" }, props: { mass: 7.85, massState: { state: "estimated", method: "example estimate", uncertainty: { pct: 10 } } } },
        { id: "PLATE1", kind: "Plate", name: "cantilever bracket plate", material: "steel-a36",
          geometry: { shape: "plate", length: "200 mm", width: "100 mm", thickness: "10 mm" } },
        { id: "SOLID1", kind: "Part", name: "fea solid", props: { fea: { step: "example.step", material: { E: 200000, nu: 0.3, source: "example steel, MPa" },
          supports: [{ bbox: [-1, -1, -1, 1, 60, 60] }], loads: [{ bbox: [99, -1, -1, 101, 60, 60], force: [0, 0, -1000] }], mesh: { size: 5 },
          allowableStress: { value: 150, source: "example allowable, MPa" } } } },
      ],
      loadCases: [{ id: "LC1", loads: [{ target: "BEAM1", pointLoad: "10 kN", compression: "50 kN" }, { target: "PLATE1", pointLoad: 2000 }] }],
    },
    exceptions: {
      "structure.crush-paths": "needs a vehicle tub frameModel with tubBox rails",
      "structure.hardpoints": "needs a tub frameModel with FA.L axle-line nodes",
      "fea.solid3d": "CalculiX kernel queued / STEP file not present for the example; props taught in guide",
      "fea.bone-stance-stress": "example carries no fea.boneStance props; props taught in guide",
    },
  },
  {
    id: "cad-geometry",
    keywords: /\b(?:cad|body\s+shell|car\s+body|clearance|interference\s+check|inertia|moment\s+of\s+inertia|support\s+polygon|static\s+stability|show\s+solid|design\s+surface|door\s+line|wheel\s+arch)\b/i,
    title: "CAD body, clearance, inertia, static stability",
    when: "the body's real solid, whether parts clear each other, rotational inertia, CG vs support polygon",
    solvers: ["cad.body", "cad.design-surface", "cad.show-solid", "geometry.clearance", "stability.static", "mass.inertia-moment"],
    guide: [
      SI,
      'geometry.clearance: an Assembly with props.clearance { tolerance (m) } over contained parts (positions + geometry); parts may carry props.serviceAccess { face: "+x"|"-x"|"+y"|"-y"|"+z"|"-z", depth (m) } and props.envelope. Bounding-box interference is a lower bound on true distance.',
      'stability.static: an Assembly with props.stability { contacts: ["<node id>", …], pose? } — CG ground projection vs the convex hull of the contact patches; margin is distance to the nearest edge. (For a free-standing object tipping, the stability family props.tipping is the planner shape.)',
      'props.mass.inertiaMoment { parts: [{ shape: "box"|"cylinder"|"sphere", massKg, extents/ radius/height (m), position: [x,y,z], rotation? }], totalMassKg? } — inertia tensor about the assembly frame by parallel-axis; state each part mass with its source in assumptions.',
      'cad.body is a node with geometry { shape: "cad-body", … } solved around props.vehicle.packaging envelopes by the OpenCascade kernel (queued; NOT_COMPUTED until it settles). cad.design-surface needs packaging + props.tubOpenings; cad.show-solid is opt-in only (props.vehicle.showSolid: true — minutes of kernel time, a preview, never run unasked). Do not hand-author packaging envelopes; absent packaging is a named gap.',
    ],
    example: {
      nodes: [
        { id: "ASM", kind: "Assembly", name: "assembly", props: {
          clearance: { tolerance: 0.005 }, massBudget: true,
          stability: { contacts: ["FOOT1", "FOOT2", "FOOT3", "FOOT4"] },
          "mass.inertiaMoment": true,
        } },
        { id: "BOX1", kind: "Part", name: "box", material: "steel-a36", position: { x: 0, y: 0, z: "0.5 m" }, geometry: { shape: "box", length: "600 mm", width: "400 mm", height: "200 mm" } },
        { id: "FOOT1", kind: "Part", name: "foot", material: "steel-a36", position: { x: "-0.3 m", y: "-0.2 m", z: "25 mm" }, geometry: { shape: "plate", length: "100 mm", width: "100 mm", thickness: "50 mm" } },
        { id: "FOOT2", kind: "Part", name: "foot", material: "steel-a36", position: { x: "0.3 m", y: "-0.2 m", z: "25 mm" }, geometry: { shape: "plate", length: "100 mm", width: "100 mm", thickness: "50 mm" } },
        { id: "FOOT3", kind: "Part", name: "foot", material: "steel-a36", position: { x: "-0.3 m", y: "0.2 m", z: "25 mm" }, geometry: { shape: "plate", length: "100 mm", width: "100 mm", thickness: "50 mm" } },
        { id: "FOOT4", kind: "Part", name: "foot", material: "steel-a36", position: { x: "0.3 m", y: "0.2 m", z: "25 mm" }, geometry: { shape: "plate", length: "100 mm", width: "100 mm", thickness: "50 mm" } },
      ],
      edges: [{ from: "ASM", to: "BOX1", type: "CONTAINS" }, { from: "ASM", to: "FOOT1", type: "CONTAINS" },
        { from: "ASM", to: "FOOT2", type: "CONTAINS" }, { from: "ASM", to: "FOOT3", type: "CONTAINS" }, { from: "ASM", to: "FOOT4", type: "CONTAINS" }],
    },
    exceptions: {
      "mass.inertia-moment": "props.mass is a typed quantity in the compiler, so nested props.mass.inertiaMoment cannot compile today; shape taught in guide, marker targets the solver",
      "cad.body": "needs cad-body geometry + packaging + OpenCascade kernel",
      "cad.design-surface": "needs props.vehicle.packaging + tubOpenings",
      "cad.show-solid": "opt-in kernel preview (props.vehicle.showSolid); never run unasked",
    },
  },

  {
    id: "materials-formulation",
    keywords: /\b(?:composite|formulation|constituent|filler|fibre|fiber|glass\s+fibre|carbon\s+fibre|graphene|micromechanics|modulus|halpin|mori|voigt|reuss|cte|thermal\s+expansion|viscoelastic|prony|creep|relaxation|crystal|aggregate|rule\s+of\s+mixtures|wt\s*%|vol\s*%|hdpe|polymer\s+blend|compound)\b/i,
    title: "Material formulations (composites: stiffness, conductivity, CTE, viscoelastic)",
    when: "a formulated material (matrix + fillers): what its properties screen to, with cited constituent data",
    solvers: ["material.composition-check", "material.density-rom", "material.mass-to-volume", "material.basis-discriminator",
      "material.modulus-bounds", "material.modulus-halpin-tsai", "material.modulus-mori-tanaka", "material.tensile-bounds",
      "material.crystal-aggregate", "material.modulus-hashin-shtrikman", "material.modulus-mori-tanaka-random",
      "material.k-maxwell-garnett", "material.k-lewis-nielsen", "material.k-multiphase", "material.heat-dissipation-screen",
      "material.cte-turner", "material.cte-schapery", "material.cte-multiphase", "material.thermal-transitions",
      "material.viscoelastic-prony", "material.impact-recovery-screen", "material.viscoelastic-composite",
      "material.chemical-compatibility"],
    guide: [
      SI,
      'A Material node with props.formulation = { schema: "conkay.material-ir/1", id, name, basis: "mass"|"volume"|"unknown", statedTotal, nominal: { fractions: [{ id, pct }] }, constituents: [{ id, name, classId, fraction: { min, max } (%), properties: { density: { lo, hi, unit: "kg/m3", claimRef }, youngsModulus: { lo, hi } (Pa), poisson: { lo, hi }, tensileStrength, diameter (m), conductivity (W/(m·K)), cte (1/K) } }] } — every property interval cited (claimRef/source); a constituent with no cited value is null and the solvers that need it are NOT_COMPUTED naming it. Basis "unknown" when the source does not say mass or volume — never guess it.',
      'props.micromechanics { filler: "<constituent id>", shape: "fibre"|"platelet"|"sphere", aspectRatio: n | { lo, hi }, fibreLengthM: { lo, hi }, interfacialShearStrengthPa, matrixStressAtFailurePa, orientationFactor, phases: { <id>: { aspectRatio, interfaceResistance?: { R, a11, a33 } } } } — τ, fibre length and aspect ratio are measured inputs, never assumed; Mori–Tanaka is spherical fillers only; bounds are bounds, not predictions.',
      'props.viscoelastic { prony: { Einf, terms: [{ E, tau }] }, source, strain?, timesS?, temperatureK?, shift?: { kind: "arrhenius"|"wlf", … }, frequencyHz?, phases? } + props.impact { strainAmplitude, frequencyHz }: a filled compound has no Prony series until its own DMA test — the unfilled matrix series is labelled not-the-compound. Charpy/Izod are never predicted.',
      'props.crystal { stiffnessGPa: 6×6 Voigt | trigonal: { C11, C12, C13, C14, C33, C44 }, conductivity?, cte?, source } on any node (material.crystal-aggregate). material.chemical-compatibility is a sourced lookup: unknown where no source was read.',
    ],
    example: {
      nodes: [{ id: "MAT", kind: "Material", name: "HDPE + E-glass", props: {
        formulation: { schema: "conkay.material-ir/1", id: "example:hdpe-glass", name: "HDPE + E-glass (example)", basis: "volume", basisNote: null, statedTotal: 100,
          nominal: { fractions: [{ id: "hdpe", pct: 90 }, { id: "glass", pct: 10 }] },
          constituents: [
            { id: "hdpe", name: "HDPE", classId: "hdpe", fraction: { min: 90, max: 90 }, properties: {
              density: { lo: 950, hi: 950, unit: "kg/m3", claimRef: "example" }, youngsModulus: { lo: 1.09e9, hi: 1.09e9 }, poisson: { lo: 0.41, hi: 0.41 },
              conductivity: { lo: 0.45, hi: 0.5 }, cte: { lo: 1.2e-4, hi: 1.8e-4 } } },
            { id: "glass", name: "E-glass", classId: null, fraction: { min: 10, max: 10 }, properties: {
              density: { lo: 2550, hi: 2550, unit: "kg/m3", claimRef: "example" }, youngsModulus: { lo: 70e9, hi: 72e9 }, poisson: { lo: 0.22, hi: 0.22 },
              tensileStrength: { lo: 2.0e9, hi: 2.6e9 }, diameter: { lo: 13e-6, hi: 13e-6 }, conductivity: { lo: 1.0, hi: 1.3 }, cte: { lo: 5e-6, hi: 5e-6 } } },
          ] },
        micromechanics: { filler: "glass", shape: "sphere", aspectRatio: 1, fibreLengthM: { lo: 0.3e-3, hi: 0.6e-3 },
          interfacialShearStrengthPa: 12e6, matrixStressAtFailurePa: 18e6, orientationFactor: 0.3,
          phases: { hdpe: { aspectRatio: 1 }, glass: { aspectRatio: 1 } } },
        viscoelastic: { prony: { Einf: 2.0e8, terms: [{ E: 3.0e8, tau: 10 }, { E: 1.0e8, tau: 1000 }] }, source: "example DMA series", strain: 0.002, timesS: [0, 100, 1000], frequencyHz: 1 },
        impact: { strainAmplitude: 0.002, frequencyHz: 1 },
        crystal: { trigonal: { C11: 100, C12: 30, C13: 20, C14: 0, C33: 120, C44: 35 }, source: "example crystal" },
      } }],
    },
    exceptions: {
      "material.tensile-bounds": "Kelly-Tyson needs micromechanics.shape fibre; example is sphere for Mori-Tanaka (shape conflict, guide states both)",
      "material.heat-dissipation-screen": "targets only graphene-bearing formulations; example has none",
    },
  },
  {
    id: "electrical-systems",
    keywords: /\b(?:motor\s+thermal|winding|battery\s+budget|energy\s+budget|solar\s+panel|solar\s+yield|photovoltaic|energy\s+balance|conservation\s+of\s+energy|perpetual|self-sustaining|bus\s+voltage|duty\s+cycle)\b/i,
    title: "Electrical systems (motor winding heat, battery energy, solar yield, energy balance)",
    when: "motors heating under torque, a battery's energy over a duty cycle, solar intake vs load",
    solvers: ["electrical.motor-thermal", "electrical.battery-budget", "electrical.budget", "energy.solar-yield", "conservation.energy"],
    guide: [
      SI, NS,
      'props.electrical.motorThermal { torqueNm, jointOmegaRad?, motor: { Kt (N·m/A), gearRatio, efficiency, windingResistanceOhm, thermalResistanceKW, thermalCapacitanceJK, maxTempK, ambientK, source }, dutyCycle?, durationS? } — winding-side heat; a bus voltage below the required terminal voltage is FAIL, not a warning.',
      'props.electrical.batteryBudget { frames: [{ t, joints: { linkId: { tau, omega } } }], actuatorMap: { linkId: { Kt, gearRatio, efficiency, resistanceOhm } }, battery: { capacityWh, usableFraction }, countRegen? } — holding torque at zero speed still draws copper-loss current; regen counts only when countRegen is true.',
      'An Assembly with props.electrical { battery: "<pack node id>", solarPanel?: "<panel node id>", dcdcEfficiency: { value, state }, profile: { walkFraction, walkLoadFactor, standLoadFactor }, policy: { maxSimultaneousPeak }, operatingHoursPerDay?, recovered?, claim? }; pack node props.battery { series, parallel, cell: { model, energyWh, nominalV, minV, maxV, maxContinuousA, source }, usableFraction, reserveFraction }; panel node props.solar { panel: { lengthM, widthM, efficiency, nameplateW, tempCoeffPctPerC, noctC, source }, irradianceDaily: { value (kWh/m²/day), state, source }, systemLosses, controllerEfficiency }; contained loads props.load { rail: "actuators", voltageV, ratedCurrentA, peakCurrentA } or { rail, typicalW, peakW }: electrical.budget (peak/average/runtime), energy.solar-yield, conservation.energy (recovered energy credited only when measured; a perpetual claim is contradicted by a negative balance).',
    ],
    example: {
      nodes: [
        { id: "SYS", kind: "Assembly", name: "power system", props: {
          electrical: { battery: "PACK", solarPanel: "PANEL", dcdcEfficiency: { value: 0.92, state: "estimated", basis: "example" },
            profile: { walkFraction: { value: 0.5, state: "estimated" }, walkLoadFactor: { value: 1, state: "estimated" }, standLoadFactor: { value: 0.3, state: "estimated" } },
            policy: { maxSimultaneousPeak: { value: 2, state: "estimated" } }, operatingHoursPerDay: 10,
            motorThermal: { torqueNm: 20, jointOmegaRad: 2, dutyCycle: 0.5, durationS: 600,
              motor: { Kt: 0.1, gearRatio: 10, efficiency: 0.9, windingResistanceOhm: 0.5, thermalResistanceKW: 1.5, thermalCapacitanceJK: 200, maxTempK: 393, ambientK: 298, source: "example datasheet" } },
            batteryBudget: { frames: [{ t: 0, joints: { hip: { tau: 20, omega: 0.5 } } }, { t: 60, joints: { hip: { tau: 10, omega: 0.5 } } }],
              actuatorMap: { hip: { Kt: 0.1, gearRatio: 10, efficiency: 0.9, resistanceOhm: 0.5 } }, battery: { capacityWh: 2000, usableFraction: 0.8 } },
          },
          "electrical.motorThermal": true, "electrical.batteryBudget": true,
        } },
        { id: "PACK", kind: "Part", name: "battery pack", props: { battery: { series: 12, parallel: 4,
          cell: { model: "example cell", energyWh: 18, nominalV: 3.7, minV: 3.0, maxV: 4.2, maxContinuousA: 20, source: "example datasheet" },
          usableFraction: { value: 0.8, state: "estimated" }, reserveFraction: { value: 0.1, state: "estimated" } } } },
        { id: "PANEL", kind: "Part", name: "solar panel", props: { solar: {
          panel: { lengthM: 2, widthM: 1, efficiency: 0.2, nameplateW: 400, tempCoeffPctPerC: -0.35, noctC: 47, source: "example datasheet" },
          irradianceDaily: { value: 4.5, state: "estimated", basis: "example site", source: "example" },
          systemLosses: { value: 0.14, source: "PVWatts default" }, controllerEfficiency: { value: 0.97, state: "estimated" } } } },
        { id: "LOAD1", kind: "Part", name: "controller", props: { load: { rail: "compute", typicalW: { value: 30, state: "estimated" }, peakW: 50 } } },
        { id: "ACTLOAD", kind: "Actuator", name: "hip motor", props: { load: { rail: "actuators", voltageV: 48, ratedCurrentA: 5, peakCurrentA: 15, source: "example datasheet" } } },
      ],
      edges: [{ from: "SYS", to: "LOAD1", type: "CONTAINS" }, { from: "SYS", to: "ACTLOAD", type: "CONTAINS" }, { from: "SYS", to: "PACK", type: "CONTAINS" }, { from: "SYS", to: "PANEL", type: "CONTAINS" }],
    },
  },
  {
    id: "electromagnetics",
    keywords: /\b(?:electromagnetic|fdtd|meep|magnetostatic|magnetic\s+field|coil|reflectance|transmittance|dielectric|optical\s+coating|thin\s+film|fenicsx|flux\s+density)\b/i,
    title: "Electromagnetics (FDTD layer stack, magnetostatic FEA)",
    when: "optical coatings/windows by FDTD, or 2-D magnetic fields of coils and cores",
    solvers: ["em.fdtd", "em.magnetostatic"],
    guide: [
      SI,
      'props.em { layers: [{ n, thickness }], nIncident?, nSubstrate?, fcen, df, nfreq?, resolution?, maxReflectance?: { value, source }, minTransmittance?: { value, source } } in Meep units (length a, frequency c/a) — normal incidence, lossless planar layers. Queues the Meep kernel: first run NOT_COMPUTED "kernel run pending".',
      'props.magnetics { domain: { type: "rect", x0, y0, x1, y1 } | { type: "disk", cx?, cy?, r }, boundary?, regions: [{ shape: "rect"|"disk"|"annulus", …, muR?, J? (A/m²) | I? (A), h? (m) }], probes?, maxFluxDensity?: { value, source }, minFluxDensity?: { value, source } } in SI (m, A, T) — 2-D planar, linear media. Queues the FEniCSx kernel likewise.',
    ],
    example: {
      nodes: [{ id: "OPT", kind: "Part", name: "coating + coil", props: {
        em: { layers: [{ n: 1.38, thickness: 0.25 }], nIncident: 1, nSubstrate: 1.5, fcen: 1, df: 0.4, resolution: 40 },
        magnetics: { domain: { type: "rect", x0: -0.05, y0: -0.05, x1: 0.05, y1: 0.05 },
          regions: [{ shape: "disk", cx: 0, cy: 0, r: 0.01, muR: 1, I: 10 }], h: 0.005, probes: [{ x: 0.02, y: 0 }] },
      } }],
    },
    exceptions: {
      "em.fdtd": "Meep kernel queued / not installed on this host; props taught in guide",
      "em.magnetostatic": "FEniCSx kernel queued / not installed on this host; props taught in guide",
    },
  },

  {
    id: "thermal-fluid-systems",
    keywords: /\b(?:brake|rotor|coolant|radiator|cooling\s+opening|hydrogen\s+tank|permeation|liner|type\s+iv|heat\s+rejection)\b/i,
    title: "Thermal/fluid systems (brake stop, coolant loop, cooling opening, H2 permeation)",
    when: "a vehicle's brake/cooling heat, or hydrogen permeating a composite tank liner",
    solvers: ["thermal.brake-stop", "fluid.coolant-loop", "fluid.cooling-opening", "vessel.h2-permeation"],
    guide: [
      SI,
      'props.brakeThermal { vehicle: "<vehicle id>", stopFromRequirement: "<requirement id>", rotor: { outerRadiusM, massKg }, material: { densityKgM3, specificHeatJkgK, conductivityWmK, source }, estimates: { decelerationG, frontShare, rotorHeatShare, padRadialHeightM, initialTempC } each { value, range, state, basis }, rotorsOnAxle } on the brake node — one stop from the top-speed requirement; no service/fade limit is checked unless a sourced rating exists, and the run says so.',
      'props.coolantLoop { engine: "<engine node id>", pump: { points: [{ flow, pressureRise }] }, water: { rho, mu, cp }, choices } on the radiator node, engine/motor as props.component library entries with sourced peak power: pump flow must lie inside its published curve (interpolation only); radiator/block pressure drops unknown, so never a PASS — a budget they must fit.',
      'fluid.cooling-opening targets a node with props.component "cooling.…" (library radiator with sourced core face + fan flow): opening area and air temperature rise, not a heat-exchanger rating.',
      'vessel.h2-permeation: a Material node (props.formulation) + props.h2Vessel { permeability: { P, T, source } (measured, this compound), linerThicknessM, innerAreaM2, waterVolumeL, nwpPa, temperatureK, activationEnergyJmol?: { value, source }, platelet?: { aspectRatio } } — Q = P·A·Δp/L per litre vs ISO 19881; another temperature needs a stated Ep.',
    ],
    example: {
      nodes: [
        { id: "MAT", kind: "Material", name: "HDPE liner", props: {
          formulation: { schema: "conkay.material-ir/1", id: "example:hdpe", name: "HDPE (example)", basis: "mass", basisNote: null, statedTotal: 100,
            nominal: { fractions: [{ id: "hdpe", pct: 100 }] },
            constituents: [{ id: "hdpe", name: "HDPE", classId: "hdpe", fraction: { min: 100, max: 100 }, properties: { density: { lo: 950, hi: 950, unit: "kg/m3", claimRef: "example" } } }] },
          h2Vessel: { permeability: { P: 1e-15, T: 288, source: "example measured permeability" }, linerThicknessM: 0.005, innerAreaM2: 1.2, waterVolumeL: 50, nwpPa: 70e6, temperatureK: 288 },
        } },
        { id: "BRAKE", kind: "Part", name: "front brake", props: { brakeThermal: { vehicle: "CAR", stopFromRequirement: "REQ-TOP",
          rotor: { outerRadiusM: 0.17, widthM: 0.032, massKg: 8, construction: "vented", massSource: { url: "https://example.invalid/rotor" }, dimensionsSource: { url: "https://example.invalid/rotor" } },
          material: { densityKgM3: 7200, specificHeatJkgK: 460, conductivityWmK: 50, solidusC: 1150, referenceTempC: 20, state: "estimated", basis: "example cast iron", source: { url: "https://example.invalid/iron" } },
          estimates: { decelerationG: { value: 0.8, range: [0.6, 1.0], state: "estimated", basis: "example" },
            frontShare: { value: 0.7, range: [0.6, 0.8], state: "estimated", basis: "example" },
            rotorHeatShare: { value: 0.9, range: [0.85, 0.95], state: "estimated", basis: "example" },
            padRadialHeightM: { value: 0.05, range: [0.04, 0.06], state: "estimated", basis: "example" },
            initialTempC: { value: 20, range: [10, 30], state: "estimated", basis: "example" } },
          rotorsOnAxle: 2 } } },
        { id: "RADIATOR", kind: "Part", name: "radiator", props: { component: "cooling.example", coolantLoop: { engine: "ENGINE" } } },
        { id: "CAR", kind: "Assembly", name: "car", props: { vehicle: { dragCoefficient: 0.32, frontalArea: 2.2, rollingResistance: 0.01, drivelineEfficiency: 0.9 } } },
        { id: "CARBODY", kind: "Part", name: "car body", material: "steel-a36", position: { x: "1.35 m", y: 0, z: "0.5 m" }, geometry: { shape: "box", length: "4.4 m", width: "1.8 m", height: "0.6 m" } },
        { id: "ENGINE", kind: "Actuator", name: "engine", material: "steel-a36", position: { x: "0.4 m", y: 0, z: "0.5 m" }, geometry: { shape: "box", length: "0.8 m", width: "0.6 m", height: "0.6 m" }, props: { maxPower: 150000 } },
      ],
      edges: [{ from: "CAR", to: "CARBODY", type: "CONTAINS" }, { from: "CAR", to: "ENGINE", type: "CONTAINS" }],
      requirements: [{ id: "REQ-TOP", label: "top speed at least 50 m/s", of: { solver: "vehicle.top-speed", target: "CAR", output: "topSpeed" }, min: "50 m/s" }],
    },
    exceptions: {
      "fluid.coolant-loop": "needs component-library engine/pump/water data; example names the shape only",
      "fluid.cooling-opening": "needs a library cooling component with sourced core face + fan flow",
    },
  },
  {
    id: "durability-process",
    keywords: /\b(?:corrosion|galvanic|rust|fatigue|design\s+life|marine|outdoor|environment|process\s+window|extrusion|melt\s+temperature|processing\s+temperature|section\s+loss|s-n|basquin)\b/i,
    title: "Durability and process (corrosion, fatigue, process window)",
    when: "long-term limit states: what the environment and cyclic duty do over the design life",
    solvers: ["joint.galvanic-corrosion", "part.uniform-corrosion", "joint.fatigue", "actuator.fatigue-screening", "process.window"],
    guide: [
      SI,
      'Declare the exposure, never assume it: props.environment one of "indoor-dry"|"outdoor-urban"|"outdoor-rural"|"marine-atmospheric"|"marine-submerged"|"chemical", props.designLifeYears, props.allowableSectionLoss (fraction) on the Joint/Bolt/Plate node. Absent, corrosion solvers are NOT_COMPUTED naming the missing declaration. Galvanic ΔV is bolt vs plate material from the seawater series; indoor-dry has no electrolyte path.',
      'Fatigue duty: props.fatigueCategory ("A"…"E\'", AISC Table A-3.1), props.fatigueCycles, props.fatigueStressRange (Pa) on the Joint (joint.fatigue); an Actuator with props.fatigue { stressRangePa, cycles } gets Basquin screening (actuator.fatigue-screening) — screening, not a life certification.',
      'process.window: a Material node (props.formulation) + props.process { temperatureC } — stated processing temperature vs sourced HDPE melt windows/degradation onset; required process inputs are listed, not assumed.',
    ],
    example: {
      nodes: [
        { id: "J1", kind: "Joint", name: "outdoor joint", props: { environment: "outdoor-urban", designLifeYears: 25, allowableSectionLoss: 0.1,
          fatigueCategory: "C", fatigueCycles: 100000, fatigueStressRange: 60e6, shearPlanes: 1, edgeDistance: 0.04, holeDiameter: 0.011 } },
        { id: "P1", kind: "Plate", name: "plate", material: "steel-a36", geometry: { shape: "plate", length: "200 mm", width: "100 mm", thickness: "10 mm" },
          props: { environment: "outdoor-urban", designLifeYears: 25, allowableSectionLoss: 0.1 } },
        { id: "B1", kind: "Bolt", name: "M10 bolt", material: "astm-a325", geometry: { shape: "bolt", diameter: "10 mm", length: "40 mm" },
          props: { environment: "outdoor-urban", designLifeYears: 25, allowableSectionLoss: 0.1, stressArea: 58e-6 } },
        { id: "ACT1", kind: "Actuator", name: "actuator", material: "steel-a36", geometry: { shape: "cylinder", diameter: "80 mm", length: "150 mm" }, props: { fatigue: { stressRangePa: 120e6, cycles: 100000 } } },
        { id: "MAT", kind: "Material", name: "HDPE compound", props: {
          formulation: { schema: "conkay.material-ir/1", id: "example:hdpe2", name: "HDPE (example)", basis: "mass", basisNote: null, statedTotal: 100,
            nominal: { fractions: [{ id: "hdpe", pct: 100 }] },
            constituents: [{ id: "hdpe", name: "HDPE", classId: "hdpe", fraction: { min: 100, max: 100 }, properties: { density: { lo: 950, hi: 950, unit: "kg/m3", claimRef: "example" } } }] },
          process: { temperatureC: 220 },
        } },
      ],
      edges: [{ from: "J1", to: "P1", type: "CONTAINS" }, { from: "J1", to: "B1", type: "CONTAINS" }],
      loadCases: [{ id: "LC1", loads: [{ target: "J1", shear: "5 kN" }] }],
    },
  },
  {
    id: "safety-requirements",
    keywords: /\b(?:safety\s+case|single\s+failure|common\s+cause|redundan|fault\s+tree|cut\s+set|requirement|acceptance\s+criteria|must\s+not\s+exceed|at\s+least|at\s+most)\b/i,
    title: "Requirements and safety case (bounds on solver outputs, single-failure screen)",
    when: "a stated bound a solver output must meet, or redundancy that must survive one failure",
    solvers: ["requirement.check", "safety.single-failure", "safety.cross-function"],
    guide: [
      'A requirement is { id, of: { solver: "<solver id>", target: "<node id>", output: "<output name>" }, min?: "<quantity with unit>", max?: "<quantity with unit>" } at the top level of the IR. The value always comes from that solver run; a requirement whose value was not computed is NOT_COMPUTED, never assumed to pass. State the person\'s bound as a requirement, not in prose.',
      'Safety case nodes: SafetyCase; SafetyFunction { props.trains: ["<train id>", …], props.successCriterion: { k } } (k of n trains); SafetyTrain { props.function, props.components: [...] }; SafetyComponent { props.train, props.requires: [...], props.anyOf: [...], props.dcBus? }; SupportItem { props.supportKind, props.requires?, props.anyOf? }. safety.single-failure / safety.cross-function screen the declared graph: a PASS means no single support item defeats the redundancy as declared — never "safe".',
    ],
    example: {
      nodes: [
        { id: "SC", kind: "SafetyCase", name: "example safety case" },
        { id: "SF1", kind: "SafetyFunction", name: "cooling", props: { trains: ["T-A", "T-B"], successCriterion: { k: 1 } } },
        { id: "T-A", kind: "SafetyTrain", name: "train A", props: { function: "SF1", components: ["PUMP-A"] } },
        { id: "T-B", kind: "SafetyTrain", name: "train B", props: { function: "SF1", components: ["PUMP-B"] } },
        { id: "PUMP-A", kind: "SafetyComponent", name: "pump A", props: { train: "T-A", requires: ["BUS-A"] } },
        { id: "PUMP-B", kind: "SafetyComponent", name: "pump B", props: { train: "T-B", requires: ["BUS-B"] } },
        { id: "BUS-A", kind: "SupportItem", name: "bus A", props: { supportKind: "dc-bus" } },
        { id: "BUS-B", kind: "SupportItem", name: "bus B", props: { supportKind: "dc-bus" } },
        { id: "BOARD", kind: "Part", name: "board", material: "steel-a36", geometry: { shape: "plate", length: "900 mm", width: "250 mm", thickness: "5 mm" } },
      ],
      requirements: [{ id: "REQ-MASS", label: "board mass at most 20 kg", of: { solver: "mass.part", target: "BOARD", output: "mass" }, max: "20 kg" }],
    },
  },
];

/**
 * Named exceptions: registry solvers with no graph route (targets () => []).
 * They are direct-call library solvers (math, UQ, surrogate, co-simulation…),
 * reachable via conkay_design.solve.direct (typed ports) and, for the
 * dimension-typed ones, as compose chain checks. The planner may route a
 * check through solve.direct / a compose step, but must never author
 * design-graph props for them or claim they checked a design graph.
 * Counted at source by the coverage pin: every registry solver is either
 * taught by a family or named here.
 */
export const DIRECT_CALL_EXCEPTIONS = Object.freeze([
  "props.material", "refdata.lookup", "verify.mesh-convergence",
  "math.symbolic", "math.units-dimensional", "math.linsolve", "math.eigen", "math.svd-lsq",
  "math.roots", "math.quadrature", "math.dae", "math.bvp", "math.pde-fem", "math.pde-fdm-fvm",
  "math.integral-eq", "math.interp-fit", "math.transforms", "math.special", "math.series-asymptotic",
  "math.sde", "math.dde", "math.arbitrary-precision", "math.number-theory", "math.graph",
  "math.logic-sat", "math.geometry-comp", "math.tensor-continuum",
  "verify.mms", "uq.propagate", "surrogate.build", "cosim.fmi", "multiphysics.couple",
  "design.optimize-loop",
].map((id) => Object.freeze({ id, reason: "direct-call solver (targets []): reachable via conkay_design.solve.direct / compose checks; planner must not author design-graph props for it" })));
