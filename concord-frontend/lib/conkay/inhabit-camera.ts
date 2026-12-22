/**
 * Inhabit camera/collision shape for a spawned ConKay artifact.
 * Pure math (metres, x east / z south, y up): spawn pose outside the
 * door opening, eye height, AABB walls with a door gap, circle-vs-AABB
 * collision resolve. This is the envelope+openings collision shape —
 * interior collision meshes from the actual GLB are a named hand gap
 * (Godot/Unity first-person rigs are not rewired here).
 */

export interface EnvelopeM { x: number; y: number; z: number }
export interface Opening { kind: string; widthM: number; heightM: number }
export interface Pose { x: number; y: number; z: number; yawRad: number }
export interface Wall { minX: number; maxX: number; minZ: number; maxZ: number; label: string }

export const EYE_HEIGHT_M = 1.62;
export const PLAYER_RADIUS_M = 0.3;
const WALL_T = 0.15;

export function wallsFor(envelope: EnvelopeM, openings: Opening[] = []): Wall[] {
  const hx = envelope.x / 2, hz = envelope.z / 2;
  const door = openings.find((o) => o.kind === 'door');
  const doorHalf = door ? Math.min(door.widthM / 2, hx) : 0;
  const walls: Wall[] = [
    { minX: -hx, maxX: hx, minZ: -hz - WALL_T, maxZ: -hz, label: 'north wall' },
    { minX: -hx - WALL_T, maxX: -hx, minZ: -hz, maxZ: hz, label: 'west wall' },
    { minX: hx, maxX: hx + WALL_T, minZ: -hz, maxZ: hz, label: 'east wall' },
  ];
  if (doorHalf > 0) {
    // South wall split around the centred door gap.
    if (doorHalf < hx) {
      walls.push({ minX: -hx, maxX: -doorHalf, minZ: hz, maxZ: hz + WALL_T, label: 'south wall (west of door)' });
      walls.push({ minX: doorHalf, maxX: hx, minZ: hz, maxZ: hz + WALL_T, label: 'south wall (east of door)' });
    }
  } else {
    walls.push({ minX: -hx, maxX: hx, minZ: hz, maxZ: hz + WALL_T, label: 'south wall (no door stated)' });
  }
  return walls;
}

/** Spawn 2 m outside the south (door) face, facing the artifact. */
export function spawnPose(envelope: EnvelopeM): Pose {
  return { x: 0, y: EYE_HEIGHT_M, z: envelope.z / 2 + 2, yawRad: 0 };
}

export function resolveCollision(
  pos: { x: number; z: number }, walls: Wall[], radius = PLAYER_RADIUS_M,
): { x: number; z: number; collided: string[] } {
  let { x, z } = pos;
  const collided: string[] = [];
  for (const w of walls) {
    const cx = Math.max(w.minX, Math.min(w.maxX, x));
    const cz = Math.max(w.minZ, Math.min(w.maxZ, z));
    const dx = x - cx, dz = z - cz;
    const d2 = dx * dx + dz * dz;
    if (d2 >= radius * radius) continue;
    collided.push(w.label);
    if (d2 > 1e-12) {
      const d = Math.sqrt(d2);
      x = cx + (dx / d) * radius;
      z = cz + (dz / d) * radius;
    } else {
      // Centre inside the wall box: push out along the smallest exit.
      const exits = [
        { d: x - w.minX, x: w.minX - radius, z },
        { d: w.maxX - x, x: w.maxX + radius, z },
        { d: z - w.minZ, x, z: w.minZ - radius },
        { d: w.maxZ - z, x, z: w.maxZ + radius },
      ].sort((a, b) => a.d - b.d);
      x = exits[0].x; z = exits[0].z;
    }
  }
  return { x, z, collided };
}

/** Move a pose by (forward, strafe) metres in its facing frame, with collision. */
export function stepPose(
  pose: Pose, forwardM: number, strafeM: number, walls: Wall[],
): Pose & { collided: string[] } {
  // yawRad: 0 faces -z (north, into the artifact from the south spawn),
  // forward = (sin yaw, -cos yaw), right = (cos yaw, sin yaw). Tested.
  const fx = Math.sin(pose.yawRad);
  const fz = -Math.cos(pose.yawRad);
  const rx = Math.cos(pose.yawRad);
  const rz = Math.sin(pose.yawRad);
  // Substep so a fast step cannot tunnel through a 0.15 m wall.
  const dist = Math.hypot(forwardM, strafeM);
  const steps = Math.max(1, Math.ceil(dist / 0.05));
  let cur = { x: pose.x, z: pose.z };
  const collided: string[] = [];
  for (let i = 0; i < steps; i++) {
    const next = resolveCollision(
      { x: cur.x + (fx * forwardM + rx * strafeM) / steps,
        z: cur.z + (fz * forwardM + rz * strafeM) / steps },
      walls,
    );
    cur = { x: next.x, z: next.z };
    for (const c of next.collided) if (!collided.includes(c)) collided.push(c);
  }
  return { ...pose, x: cur.x, z: cur.z, collided };
}

export function insideEnvelope(pos: { x: number; z: number }, envelope: EnvelopeM): boolean {
  return Math.abs(pos.x) < envelope.x / 2 && Math.abs(pos.z) < envelope.z / 2;
}
