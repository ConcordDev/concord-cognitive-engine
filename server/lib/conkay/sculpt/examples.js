// server/lib/conkay/sculpt/examples.js
//
// Designs that come with the tool, so anyone can see what it does without an
// account or AI. They are ordinary designs: made and checked like any other.

const X_SLICE = [90, 0, 90]; // turns a side view (along y, up z) into a slab across x

export const EXAMPLES = Object.freeze([
  {
    id: "phone-stand", title: "Phone stand", about: "One piece. The phone leans back in the slot and the cable comes up through the front.", material: "pla",
    pieces: [{ name: "Stand", colour: "#e0863c", shape: { is: "cut", blend: 1,
      from: { is: "join", blend: 8, of: [
        { is: "plate", thick: 74, round: 2, at: [-37, 0, 0], turn: X_SLICE, outline: [[0, 0], [96, 0], [96, 8], [0, 8]] },
        { is: "plate", thick: 74, round: 2, at: [-37, 0, 0], turn: X_SLICE, outline: [[0, 0], [7, 0], [7, 19], [0, 19]] },
        { is: "plate", thick: 74, round: 2, at: [-37, 0, 0], turn: X_SLICE, outline: [[27, 2], [36, 2], [70, 108], [62, 110]] }] },
      take: [{ is: "rod", from: [0, -5, 13], to: [0, 24, 13], r: 7 }, { is: "box", size: [14, 30, 20], at: [0, 2, 22] }, { is: "rod", from: [0, 30, 62], to: [0, 75, 62], r: 20 }, { is: "box", size: [300, 300, 20], at: [0, 0, -10] }] } }],
  },
  {
    id: "gripper", title: "Two-finger gripper", about: "Both fingers turn on pins through the palm and open together.", material: "petg",
    pieces: [
      { name: "Palm", colour: "#5f6b7a", shape: { is: "cut", from: { is: "join", blend: 4, of: [
        { is: "body", round: 2, sections: [{ z: 0, size: [96, 40], round: 8 }, { z: 8, size: [96, 40], round: 8 }, { z: 16, size: [66, 32], round: 7 }, { z: 24, size: [62, 27], round: 6 }] },
        { is: "mirror", axis: "x", of: { is: "box", size: [18, 24, 30], round: 1, at: [20, 0, 25] } }] },
        take: [{ is: "box", size: [200, 200, 20], at: [0, 0, -10] }, { is: "mirror", axis: "x", of: { is: "repeat", count: 2, step: [0, 24, 0], of: { is: "rod", from: [41, -12, -1], to: [41, -12, 40], r: 2.2 } } }] } },
      ...[["Left finger", -1], ["Right finger", 1]].map(([name, s]) => ({ name, colour: "#e0863c", shape: { is: "join", blend: 5, of: [
        { is: "tube", path: [[20 * s, 0, 40], [35 * s, 0, 66], [27 * s, 0, 92], [9 * s, 0, 112]], r: [6.5, 6.5, 5.5, 5] },
        { is: "box", size: [5, 15, 22], round: 2, at: [5 * s, 0, 110] }, { is: "repeat", count: 4, step: [0, 0, 5], of: { is: "rod", from: [2.9 * s, -6, 102.5], to: [2.9 * s, 6, 102.5], r: 0.8, ends: "round" } }] } })),
    ],
    joints: [{ name: "open", kind: "hinge", at: [20, 0, 40], axis: [0, 1, 0], from: 0, to: 35, build: { on: "Palm", width: 15, r: 9 }, moves: ["Right finger", { piece: "Left finger", at: [-20, 0, 40], ratio: -1 }] }],
  },
  {
    id: "sliding-box", title: "Box with a sliding lid", about: "The lid runs in a groove, with 0.4 mm of room on each side.", material: "pla",
    pieces: [
      { name: "Box", colour: "#3f7d6b", shape: { is: "cut", from: { is: "box", size: [92, 62, 36], round: 3, at: [0, 0, 18] }, take: [
        { is: "box", size: [82, 52, 26], round: 2, at: [0, 0, 16] }, { is: "box", size: [82, 52, 6], at: [0, 0, 26.5] },
        { is: "box", size: [86, 62, 3.4], at: [0, -4, 30.7] }, { is: "box", size: [78, 57, 10], at: [0, -6, 37] }] } },
      { name: "Lid", colour: "#e9d9b6", shape: { is: "join", blend: 1, of: [{ is: "box", size: [85.2, 57, 2.6], at: [0, -2, 30.7] }, { is: "rod", from: [-14, -22, 32], to: [14, -22, 32], r: 1.8, ends: "round" }] } },
    ],
    joints: [{ name: "slide out", kind: "slide", axis: [0, -1, 0], from: 0, to: 56, moves: ["Lid"] }],
  },
  {
    id: "vase", title: "Twisted vase", about: "Ribs wind up a smooth body, hollowed to an even wall.", material: "pla",
    pieces: [{ name: "Vase", colour: "#7a6ff0", shape: { is: "cut",
      from: { is: "hollow", wall: 2.6, of: { is: "join", blend: 5, of: [
        { is: "lathe", smooth: true, profile: [[0, 0], [30, 0], [44, 45], [24, 105], [33, 140], [0, 140]] },
        { is: "repeat", around: "z", count: 9, of: { is: "tube", r: 4.5, path: [[29, 0, 5], [33, 27, 45], [6, 23, 105], [-12, 30, 139]] } }] } },
      take: [{ is: "box", size: [200, 200, 20], at: [0, 0, 146] }, { is: "box", size: [200, 200, 20], at: [0, 0, -10] }] } }],
  },
]);
