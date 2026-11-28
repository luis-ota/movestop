import { Pool } from 'pg';

export interface PaymentQuery {
  query<T = Record<string, unknown>>(text: string, values?: unknown[]): Promise<{ rows: T[] }>;
}
export interface PaymentDatabase extends PaymentQuery {
  transaction<T>(callback: (client: PaymentQuery) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

/** The subset of a pg pool/client used here; tests inject a fake without a server. */
export interface PoolClientLike {
  query(text: string, values?: unknown[]): Promise<{ rows: unknown[] }>;
  /** A truthy argument destroys the connection instead of returning it to the pool. */
  release(error?: Error | boolean): void;
}
export interface PoolLike {
  query(text: string, values?: unknown[]): Promise<{ rows: unknown[] }>;
  connect(): Promise<PoolClientLike>;
  on(event: 'error', listener: () => void): unknown;
  end(): Promise<void>;
}
export type PoolFactory = (connectionString: string) => PoolLike;

const defaultPoolFactory: PoolFactory = (connectionString) => new Pool({
  connectionString, max: 3, connectionTimeoutMillis: 5000, idleTimeoutMillis: 30_000,
  statement_timeout: 10_000, application_name: 'movestop-payments',
}) as unknown as PoolLike;

/** Small bounded pool; every transaction uses one checked-out connection. */
export class PostgresPaymentDatabase implements PaymentDatabase {
  private readonly pool: PoolLike;
  constructor(connectionString: string, createPool: PoolFactory = defaultPoolFactory) {
    this.pool = createPool(connectionString);
    this.pool.on('error', () => console.error('[payments] Database connection error'));
  }
  async query<T = Record<string, unknown>>(text: string, values?: unknown[]): Promise<{ rows: T[] }> {
    const result = await this.pool.query(text, values);
    return { rows: result.rows as T[] };
  }
  async transaction<T>(callback: (client: PaymentQuery) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    // Only a failed ROLLBACK makes the connection suspect (it may still hold a
    // transaction or row locks), so only then is it destroyed rather than reused.
    let broken = false;
    try {
      await client.query('BEGIN');
      const result = await callback({ query: async <R>(text: string, values?: unknown[]) => {
        const response = await client.query(text, values);
        return { rows: response.rows as R[] };
      } });
      await client.query('COMMIT');
      return result;
    } catch (error) {
      try { await client.query('ROLLBACK'); } catch { broken = true; }
      throw error;
    } finally { client.release(broken ? true : undefined); }
  }
  async close(): Promise<void> { await this.pool.end(); }
}
