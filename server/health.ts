/**
 * Pure builders for the public `/healthz` payload.
 *
 * The commit marker lets the release workflow prove that the image it just
 * published is the one answering requests. Deployment status APIs can lag
 * behind the running container, so the marker is the authoritative signal.
 */

export interface HealthFields {
  ok: boolean;
  draining: boolean;
  clientAvailable: boolean;
  uptimeSeconds: number;
  rooms: number;
  maxRooms: number;
  players: number;
  connections: number;
}

const COMMIT_PATTERN = /^[0-9a-f]{7,40}$/;

/** Normalize a build commit so a misconfigured environment cannot leak into the payload. */
export function commitMarker(value: string | undefined): string {
  const commit = (value ?? '').trim().toLowerCase();
  return COMMIT_PATTERN.test(commit) ? commit : 'unknown';
}

export function healthPayload(fields: HealthFields, commit: string | undefined): Record<string, unknown> {
  return {
    ok: fields.ok,
    draining: fields.draining,
    client: fields.clientAvailable ? 'ok' : 'missing',
    commit: commitMarker(commit),
    uptime: Math.round(fields.uptimeSeconds),
    rooms: fields.rooms,
    maxRooms: fields.maxRooms,
    players: fields.players,
    connections: fields.connections,
  };
}
