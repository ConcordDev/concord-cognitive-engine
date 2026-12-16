import { api, lensRun } from '@/lib/api/client';

export function deleteWhiteboard(id: string) {
  return api.delete(`/api/whiteboard/${encodeURIComponent(id)}`);
}

export function renameWhiteboard(id: string, title: string) {
  return api.patch(`/api/whiteboard/${encodeURIComponent(id)}`, { title });
}

/** Honest note for an owner-gated board mutation. Never claims the board changed. */
export function ownerMutationNote(status: number | undefined, fallback: string): string {
  if (status === 403) return 'Only the owner can change this board.';
  if (status === 404) return 'That board is not on the server.';
  if (status === 400) return 'A board name is required.';
  return fallback;
}

export function axiosStatus(err: unknown): number | undefined {
  const response = (err as { response?: { status?: number } } | null)?.response;
  if (typeof response?.status === 'number') return response.status;
  // The api client's response interceptor converts every AxiosError via
  // fromAxiosError into a ConcordError, which carries the HTTP status as
  // `statusCode` and has no `.response`. Reading only `.response.status`
  // made every status check in this module blind in production — the
  // studio's 404 tolerance never fired and a missing board took the
  // whole lens down (MST-W1-20, capture run 20261117-080754).
  const statusCode = (err as { statusCode?: number } | null)?.statusCode;
  return typeof statusCode === 'number' ? statusCode : undefined;
}

/**
 * S2 commit step for a board delete whose Undo window has lapsed: the
 * DTU delete for canvas boards (a 404 counts as already gone), then the
 * permanent removal of the board-store record. False when the DTU
 * delete was refused — the record then stays in Trash, recoverable.
 */
export async function commitDeletedBoard(id: string, isCanvas: boolean): Promise<boolean> {
  if (isCanvas) {
    try {
      await deleteWhiteboard(id);
    } catch (err) {
      if (axiosStatus(err) !== 404) return false;
    }
  }
  try {
    const r = await lensRun({ domain: 'whiteboard', action: 'board-delete-permanent', input: { id } });
    return r.data?.ok !== false;
  } catch {
    return false;
  }
}
