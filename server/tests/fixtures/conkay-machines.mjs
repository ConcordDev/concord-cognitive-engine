// Five machines as Kay would plan them: real parts at real places, each part of the
// frame lying on its own joints. Used to prove that builds which are not brackets hold together,
// solve, and can be handed to the solid solver.
const mm = (v) => `${v} mm`;
const pos = ([x, y, z]) => ({ x: mm(x), y: mm(y), z: mm(z) });
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const mid = (a, b) => a.map((v, i) => (v + b[i]) / 2);

/** joints: { id: [x, y, z] }, members: [part id, from, to, geometry, material] or, for a split shaft, [id, [j1, j2, …], geometry, material]. */
function machine({ id, name, joints, members, supports, cases, others = [], fs = 2 }) {
  const parts = [], lines = [];
  for (const m of members) {
    const [pid, a, b, geometry, material, over = 0] = m;
    const path = Array.isArray(a) ? a : [a, b];
    const from = joints[path[0]], to = joints[path.at(-1)];
    parts.push({ id: pid, kind: "Part", name: pid.toLowerCase().replace(/_/g, " "), material, position: pos(mid(from, to)), geometry: { ...geometry, length: mm(dist(from, to) + over) } });
    for (let i = 1; i < path.length; i++) lines.push({ id: path.length > 2 ? `${pid}_${i}` : `${pid}_M`, i: path[i - 1], j: path[i], part: pid });
  }
  return {
    design: { id, name },
    nodes: [
      { id: "ASM", kind: "Assembly", name, props: { frameModel: {
        nodes: Object.entries(joints).map(([j, p]) => ({ id: j, ...pos(p) })), members: lines, supports,
        loadCases: cases.map((c) => ({ id: c.id, nodal: c.loads.map(([node, F, M]) => ({ node, F: F.map((v) => (v ? `${v} N` : 0)), ...(M ? { M: M.map((v) => (v ? `${v} N·m` : 0)) } : {}) })) })),
        factorOfSafety: { value: fs, basis: "design rule" } } } },
      ...parts, ...others,
    ],
    edges: [...parts, ...others].map((p) => ({ from: "ASM", to: p.id, type: "CONTAINS" })),
  };
}
const solid = (id, material, at, geometry, axis) => ({ id, kind: "Part", name: id.toLowerCase().replace(/_/g, " "), material, position: pos(at), geometry, ...(axis ? { props: { axis } } : {}) });
const tube = (od, wall) => ({ shape: "round-tube", outerDiameter: mm(od), wall: mm(wall) });
const box = (l, w, h) => ({ shape: "box", length: mm(l), width: mm(w), height: mm(h) });
const rod = (d, l) => ({ shape: "rod", diameter: mm(d), ...(l ? { length: mm(l) } : {}) });
const AL = "aluminum-6061-t6", ST = "steel-a36";

/** A 450 mm quadcopter: four arms from a hub, motors on the tips, battery under the hub. */
export const drone = () => {
  const r = 225 * Math.SQRT1_2, tips = { FL: [r, r, 0], FR: [r, -r, 0], RL: [-r, r, 0], RR: [-r, -r, 0] };
  return machine({
    id: "drone", name: "quadcopter", joints: { HUB: [0, 0, 0], ...tips },
    members: Object.keys(tips).map((t) => [`ARM_${t}`, "HUB", t, tube(16, 1.5), AL]),
    supports: [{ node: "HUB", fix: "fixed" }],
    cases: [{ id: "full-throttle", loads: Object.keys(tips).map((t) => [t, [0, 0, 12]]) }],
    others: [
      ...Object.entries(tips).map(([t, p]) => solid(`MOTOR_${t}`, AL, [p[0], p[1], 20], rod(28, 26), "z")),
      solid("TOP_PLATE", AL, [0, 0, 9], { shape: "plate", length: mm(110), width: mm(110), thickness: mm(2) }),
      solid("BATTERY", "abs", [0, 0, -23], box(105, 35, 30)),
    ],
  });
};

/** A single-stage reducer: two shafts on bearings, a 1:3 spur pair at 60 mm centres. */
export const gearbox = () => machine({
  id: "gearbox", name: "3:1 gearbox", fs: 2,
  joints: { A1: [0, 0, 0], A2: [60, 0, 0], A3: [120, 0, 0], B1: [0, 60, 0], B2: [60, 60, 0], B3: [120, 60, 0] },
  members: [["INPUT_SHAFT", ["A1", "A2", "A3"], null, rod(15), ST, 40], ["OUTPUT_SHAFT", ["B1", "B2", "B3"], null, rod(20), ST, 40]],
  supports: [{ node: "A1", fix: ["x", "y", "z", "rx"] }, { node: "A3", fix: ["y", "z"] }, { node: "B1", fix: ["x", "y", "z", "rx"] }, { node: "B3", fix: ["y", "z"] }],
  // 10 N·m in at a 30 mm pitch diameter: 667 N tangential, 243 N pushing the gears apart (20° pressure angle)
  cases: [{ id: "rated-torque", loads: [["A2", [0, -243, -667], [10, 0, 0]], ["B2", [0, 243, 667], [30, 0, 0]]] }],
  others: [
    solid("PINION", ST, [60, 0, 0], rod(30, 20), "x"), solid("GEAR", ST, [60, 60, 0], rod(90, 20), "x"),
    solid("SIDE_LEFT", AL, [-6, 30, 0], box(12, 170, 110)), solid("SIDE_RIGHT", AL, [126, 30, 0], box(12, 170, 110)),
    solid("BASE", AL, [60, 30, -60], box(144, 170, 10)),
  ],
});

/** A three-joint arm reaching out 700 mm with 5 kg in the gripper. */
export const robotArm = () => machine({
  id: "arm", name: "robot arm", fs: 3,
  joints: { FLOOR: [0, 0, 0], SHOULDER: [0, 0, 300], ELBOW: [350, 0, 500], WRIST: [700, 0, 400] },
  members: [["COLUMN", "FLOOR", "SHOULDER", tube(90, 4), AL], ["UPPER_ARM", "SHOULDER", "ELBOW", tube(60, 3), AL], ["FOREARM", "ELBOW", "WRIST", tube(50, 3), AL]],
  supports: [{ node: "FLOOR", fix: "fixed" }],
  cases: [{ id: "reach", loads: [["WRIST", [0, 0, -98]], ["ELBOW", [0, 0, -30]]] }],
  others: [solid("BASE_PLATE", ST, [0, 0, -5], { shape: "plate", length: mm(250), width: mm(250), thickness: mm(10) }), solid("SHOULDER_MOTOR", AL, [0, 0, 300], rod(80, 130), "y"), solid("ELBOW_MOTOR", AL, [350, 0, 500], rod(60, 110), "y"), solid("GRIPPER", AL, [725, 0, 400], box(60, 60, 50))],
});

/** A small wind turbine: a 6 m tapered-load tower, nacelle, hub and three 1.2 m blades. */
export const windTurbine = () => {
  const blades = [0, 120, 240].map((deg) => { const a = (deg * Math.PI) / 180; return [-360, 1200 * Math.sin(a), 6100 + 1200 * Math.cos(a)]; });
  return machine({
    id: "turbine", name: "1 kW wind turbine", fs: 2,
    joints: { GROUND: [0, 0, 0], TOP: [0, 0, 6100], HUB: [-360, 0, 6100], T1: blades[0], T2: blades[1], T3: blades[2] },
    members: [["TOWER", "GROUND", "TOP", tube(168, 6), ST], ["MAIN_SHAFT", "TOP", "HUB", rod(40), ST], ...[1, 2, 3].map((k) => [`BLADE_${k}`, "HUB", `T${k}`, { shape: "box", width: mm(90), height: mm(18) }, AL])],
    supports: [{ node: "GROUND", fix: "fixed" }],
    cases: [{ id: "storm", loads: [["HUB", [900, 0, -300]], ["TOP", [150, 0, -400]], ["T1", [60, 0, 0]], ["T2", [60, 0, 0]], ["T3", [60, 0, 0]]] }],
    others: [solid("GENERATOR", ST, [130, 0, 6100], rod(160, 180), "x"), solid("FOUNDATION", ST, [0, 0, -10], { shape: "plate", length: mm(500), width: mm(500), thickness: mm(20) })],
  });
};

/** A go-kart: welded tube frame with crossmembers, four wheels on axles, engine, battery and seat. */
export const kart = (od = 38, wall = 2.5) => {
  const y = 330, z = 120;
  const J = { RL: [0, y, z], RR: [0, -y, z], SL: [500, y, z], SR: [500, -y, z], FL: [1200, y, z], FR: [1200, -y, z] };
  const T = tube(od, wall);
  const wheel = (id, x, w) => solid(id, "abs", [x, w * 470, 127], rod(254, 120), "y");
  return machine({
    id: "kart", name: "electric go-kart", fs: 1.5, joints: J,
    members: [["LEFT_RAIL", ["RL", "SL", "FL"], null, T, ST], ["RIGHT_RAIL", ["RR", "SR", "FR"], null, T, ST], ["REAR_CROSS", "RL", "RR", T, ST], ["SEAT_CROSS", "SL", "SR", T, ST], ["FRONT_CROSS", "FL", "FR", T, ST]],
    supports: [{ node: "RL", fix: ["x", "y", "z"] }, { node: "RR", fix: ["x", "z"] }, { node: "FL", fix: ["z"] }, { node: "FR", fix: ["z"] }],
    cases: [{ id: "bump-2g", loads: [["SL", [0, 0, -900]], ["SR", [0, 0, -900]]] }, { id: "braking", loads: [["SL", [500, 0, -450]], ["SR", [500, 0, -450]]] }],
    others: [
      solid("REAR_AXLE", ST, [0, 0, 91], rod(30, 1000), "y"), solid("FRONT_AXLE", ST, [1200, 0, 91], rod(30, 1000), "y"),
      wheel("WHEEL_RL", 0, 1), wheel("WHEEL_RR", 0, -1), wheel("WHEEL_FL", 1200, 1), wheel("WHEEL_FR", 1200, -1),
      solid("FLOOR", AL, [600, 0, 138], { shape: "plate", length: mm(1200), width: mm(640), thickness: mm(3) }),
      solid("SEAT", "abs", [500, 0, 290], box(350, 380, 300)), solid("BATTERY", "abs", [900, 0, 200], box(300, 200, 120)), solid("MOTOR", AL, [180, 0, 210], rod(140, 200), "y"),
    ],
  });
};
export const MACHINES = { drone, gearbox, robotArm, windTurbine, kart };
