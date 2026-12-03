import { describe, expect, it } from 'bun:test';
import { commitMarker, healthPayload, type HealthFields } from '../server/health';

const fields: HealthFields = {
  ok: true,
  draining: false,
  clientAvailable: true,
  uptimeSeconds: 12.4,
  rooms: 3,
  maxRooms: 200,
  players: 4,
  connections: 5,
};

describe('commitMarker', () => {
  it('keeps a lowercase git sha', () => {
    expect(commitMarker('70c0576785761007943092e48b83e7b1eefd9d33')).toBe('70c0576785761007943092e48b83e7b1eefd9d33');
  });

  it('normalizes case and surrounding spaces', () => {
    expect(commitMarker('  70C0576  ')).toBe('70c0576');
  });

  it('refuses missing or unexpected values', () => {
    expect(commitMarker(undefined)).toBe('unknown');
    expect(commitMarker('')).toBe('unknown');
    expect(commitMarker('unknown')).toBe('unknown');
    expect(commitMarker('not a sha')).toBe('unknown');
    expect(commitMarker('70c0576<script>')).toBe('unknown');
  });
});

describe('healthPayload', () => {
  it('reports the runtime fields and the build commit', () => {
    expect(healthPayload(fields, '70c0576')).toEqual({
      ok: true,
      draining: false,
      client: 'ok',
      commit: '70c0576',
      uptime: 12,
      rooms: 3,
      maxRooms: 200,
      players: 4,
      connections: 5,
    });
  });

  it('marks a missing client and unknown commit without dropping fields', () => {
    const payload = healthPayload({ ...fields, ok: false, clientAvailable: false }, undefined);
    expect(payload).toMatchObject({ ok: false, client: 'missing', commit: 'unknown' });
    expect(Object.keys(payload)).toEqual([
      'ok', 'draining', 'client', 'commit', 'uptime', 'rooms', 'maxRooms', 'players', 'connections',
    ]);
  });
});
