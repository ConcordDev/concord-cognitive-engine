// Orgs/cohorts client model — defensive normalization of the
// /api/local/orgs shapes (server lane owns them; this never invents
// a role or membership the server did not state).

export type OrgRole = 'owner' | 'admin' | 'teacher' | 'member';
const ROLES: OrgRole[] = ['owner', 'admin', 'teacher', 'member'];
export const roleRank = (role: string | null | undefined): number =>
  ROLES.indexOf(role as OrgRole) === -1 ? -1 : ROLES.length - ROLES.indexOf(role as OrgRole);

export interface OrgCohort {
  id: string;
  name: string;
  memberIds: string[];
  amMember: boolean;
}
export interface LocalOrg {
  id: string;
  name: string;
  ownerId: string;
  myRole: OrgRole | null;
  members: { userId: string; role: OrgRole }[];
  cohorts: OrgCohort[];
  policyCaps: { maxGrantMode?: string; execAllowed?: boolean; pairingAllowed?: boolean };
}

function asRecord(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}
const asRole = (v: unknown): OrgRole | null =>
  typeof v === 'string' && (ROLES as string[]).includes(v) ? (v as OrgRole) : null;

export function normalizeOrg(raw: unknown): LocalOrg | null {
  const r = asRecord(raw);
  if (typeof r.id !== 'string' || !r.id || typeof r.name !== 'string') return null;
  const members = (Array.isArray(r.members) ? r.members : [])
    .map((m) => {
      const rec = asRecord(m);
      const role = asRole(rec.role);
      return typeof rec.userId === 'string' && role ? { userId: rec.userId, role } : null;
    })
    .filter((m): m is { userId: string; role: OrgRole } => m !== null);
  const cohorts = (Array.isArray(r.cohorts) ? r.cohorts : [])
    .map((c) => {
      const rec = asRecord(c);
      if (typeof rec.id !== 'string' || typeof rec.name !== 'string') return null;
      return {
        id: rec.id,
        name: rec.name,
        memberIds: (Array.isArray(rec.memberIds) ? rec.memberIds : [])
          .filter((id): id is string => typeof id === 'string'),
        amMember: rec.amMember === true,
      };
    })
    .filter((c): c is OrgCohort => c !== null);
  const caps = asRecord(r.policyCaps);
  return {
    id: r.id,
    name: r.name,
    ownerId: typeof r.ownerId === 'string' ? r.ownerId : '',
    myRole: asRole(r.myRole),
    members,
    cohorts,
    policyCaps: {
      ...(typeof caps.maxGrantMode === 'string' ? { maxGrantMode: caps.maxGrantMode } : {}),
      ...(typeof caps.execAllowed === 'boolean' ? { execAllowed: caps.execAllowed } : {}),
      ...(typeof caps.pairingAllowed === 'boolean' ? { pairingAllowed: caps.pairingAllowed } : {}),
    },
  };
}

export function normalizeOrgs(raw: unknown): LocalOrg[] {
  const list = Array.isArray(raw) ? raw : asRecord(raw).orgs;
  return (Array.isArray(list) ? list : [])
    .map(normalizeOrg)
    .filter((o): o is LocalOrg => o !== null);
}

export const canManageMembers = (org: LocalOrg): boolean =>
  org.myRole === 'owner' || org.myRole === 'admin';
export const canTeach = (org: LocalOrg): boolean =>
  canManageMembers(org) || org.myRole === 'teacher';

/** Plain-words cap summary; empty when the org sets no caps. */
export function describeOrgCaps(org: LocalOrg): string {
  const parts: string[] = [];
  if (org.policyCaps.maxGrantMode) parts.push(`grant mode capped at ${org.policyCaps.maxGrantMode}`);
  if (org.policyCaps.execAllowed === false) parts.push('commands off');
  if (org.policyCaps.pairingAllowed === false) parts.push('pairing off');
  return parts.length ? `Org caps: ${parts.join(', ')} (can only restrict, never loosen).` : '';
}
