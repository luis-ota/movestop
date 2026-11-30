import { describe, expect, it } from 'bun:test';
import { PostgresPaymentDatabase, type PoolClientLike, type PoolLike } from '../server/payments/database';

// Deterministic pool double: records statements and release arguments. No socket,
// no server, no database. It exercises the transaction and release logic only.
interface Fake { pool: PoolLike; statements: string[]; releases: unknown[] }

function fakePool(options: { failStatement?: (text: string) => boolean; failRollback?: boolean } = {}): Fake {
  const statements: string[] = [];
  const releases: unknown[] = [];
  const client: PoolClientLike = {
    query: async (text: string) => {
      statements.push(text);
      if (text === 'ROLLBACK' && options.failRollback) throw new Error('connection lost');
      if (options.failStatement?.(text)) throw new Error('statement failed');
      return { rows: [] };
    },
    release: (error?: Error | boolean) => { releases.push(error ?? undefined); },
  };
  const pool: PoolLike = {
    query: async () => ({ rows: [] }),
    connect: async () => client,
    on: () => pool,
    end: async () => {},
  };
  return { pool, statements, releases };
}

describe('PostgresPaymentDatabase transactions with an injected pool', () => {
  it('commits and returns the client to the pool intact', async () => {
    const fake = fakePool();
    const db = new PostgresPaymentDatabase('postgresql://unused', () => fake.pool);
    const result = await db.transaction(async (sql) => { await sql.query('SELECT 1'); return 'ok'; });
    expect(result).toBe('ok');
    expect(fake.statements).toEqual(['BEGIN', 'SELECT 1', 'COMMIT']);
    expect(fake.releases).toEqual([undefined]);
  });

  it('rolls back an application error and still reuses the healthy connection', async () => {
    const fake = fakePool({ failStatement: (text) => text === 'SELECT boom' });
    const db = new PostgresPaymentDatabase('postgresql://unused', () => fake.pool);
    await expect(db.transaction(async (sql) => sql.query('SELECT boom'))).rejects.toThrow('statement failed');
    expect(fake.statements).toEqual(['BEGIN', 'SELECT boom', 'ROLLBACK']);
    expect(fake.releases).toEqual([undefined]);
  });

  it('destroys the connection when ROLLBACK itself fails, and still surfaces the original error', async () => {
    const fake = fakePool({ failStatement: (text) => text === 'SELECT boom', failRollback: true });
    const db = new PostgresPaymentDatabase('postgresql://unused', () => fake.pool);
    await expect(db.transaction(async (sql) => sql.query('SELECT boom'))).rejects.toThrow('statement failed');
    expect(fake.releases).toEqual([true]);
  });
});
