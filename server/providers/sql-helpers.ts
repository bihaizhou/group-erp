import type { DatabaseConnection, DatabaseManager } from '@nocobase/db';

export type SqlRow = Record<string, unknown>;

export interface RawSqlClient {
  raw(sql: string, bindings?: readonly unknown[]): Promise<unknown>;
}

export function extractSqlRows(result: unknown): SqlRow[] {
  if (Array.isArray(result)) return result as SqlRow[];
  if (result && typeof result === 'object' && 'rows' in result) {
    const maybeRows = (result as { rows?: unknown }).rows;
    if (Array.isArray(maybeRows)) return maybeRows as SqlRow[];
  }
  return [];
}

/**
 * Safely resolves the physical SQL table and quoted column identifiers via
 * `@nocobase/db`'s query compiler so native SQL works identically on SQLite
 * and PostgreSQL without hardcoding column casing.
 */
export function resolveSqlTable(
  conn: DatabaseConnection,
  table: string,
  fields: readonly string[],
): { tableSql: string; cols: Record<string, string> } {
  let tableSql = '';
  const cols: Record<string, string> = {};
  for (const field of fields) {
    const compiled = conn.query.selectFrom(table).select(field).compile();
    const match = /^select (.+?) as ["`][^"`]+["`] from (.+)$/iu.exec(
      compiled.sql,
    );
    if (!match) {
      throw new Error(`Cannot resolve SQL identifier for ${table}.${field}`);
    }
    cols[field] = match[1];
    tableSql = match[2];
  }
  return { tableSql, cols };
}

/**
 * Casts a string/numeric column to exact PostgreSQL NUMERIC(18,4) or SQLite REAL
 * safely handling empty/null values.
 */
export function numericCastExpr(dialect: string, colSql: string): string {
  const safeVal = `COALESCE(NULLIF(TRIM(CAST(${colSql} AS TEXT)), ''), '0')`;
  if (dialect === 'postgres') {
    return `CAST(${safeVal} AS NUMERIC(18,4))`;
  }
  return `CAST(${safeVal} AS REAL)`;
}

/**
 * Streams an entire repository in chunks so batch operations never silently
 * truncate at an arbitrary `limit`.
 */
export async function findAllChunked(
  database: DatabaseManager | DatabaseConnection,
  collection: string,
  filter?: Record<string, unknown>,
  chunkSize = 500,
  stable = false,
): Promise<SqlRow[]> {
  const results: SqlRow[] = [];
  let offset = 0;
  for (;;) {
    const batch = (await database.repository(collection).findMany({
      ...(filter && Object.keys(filter).length > 0
        ? { filter: filter as never }
        : {}),
      limit: chunkSize,
      offset,
      sort: stable ? (s) => [s.field('id').asc()] : undefined,
    })) as unknown as SqlRow[];
    results.push(...batch);
    if (batch.length < chunkSize) break;
    offset += batch.length;
  }
  return results;
}
