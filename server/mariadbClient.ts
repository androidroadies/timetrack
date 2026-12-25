import crypto from 'node:crypto';
import mysql from 'mysql2/promise';
import { SCHEMA_META, type TableMeta } from './schemaMeta.ts';
import type { LocalDiskStorageAdapter } from './storageAdapter.ts';
import type { S3StorageAdapter } from './s3StorageAdapter.ts';

type StorageAdapter = LocalDiskStorageAdapter | S3StorageAdapter;

type Row = Record<string, unknown>;
type DbError = { code?: string; message: string };
type QueryResult<T = unknown> = { data: T; error: DbError | null; count?: number | null };

interface ParsedEmbed {
  alias: string;
  targetTable: string;
  fkHint: string | null;
  innerSelect: string;
}

interface ParsedSelect {
  columns: string[] | '*';
  embeds: ParsedEmbed[];
}

interface Filter {
  sql: string;
  params: unknown[];
}

function getTableMeta(table: string): TableMeta {
  const meta = SCHEMA_META[table];
  if (!meta) throw new Error(`Unknown table: ${table}`);
  return meta;
}

function assertCol(meta: TableMeta, col: string): string {
  const trimmed = col.trim();
  if (!meta.cols.includes(trimmed) && !meta.virtuals.includes(trimmed)) {
    throw new Error(`Invalid column "${trimmed}"`);
  }
  return `\`${trimmed}\``;
}

function toMariaDatetime(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null;
  if (value instanceof Date) {
    return value.toISOString().replace('T', ' ').replace('Z', '000').slice(0, 26);
  }
  const str = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/.test(str)) {
    return str.slice(0, 26);
  }
  const ms = Date.parse(str);
  if (!Number.isFinite(ms)) return str;
  const iso = new Date(ms).toISOString(); // YYYY-MM-DDTHH:mm:ss.sssZ
  return `${iso.slice(0, 10)} ${iso.slice(11, 23)}000`;
}

function fromMariaDatetime(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value.toISOString();
  const str = String(value).trim();
  if (!str) return null;
  if (str.includes('T') && (str.endsWith('Z') || /[+-]\d{2}:\d{2}$/.test(str))) {
    const ms = Date.parse(str);
    return Number.isFinite(ms) ? new Date(ms).toISOString() : str;
  }
  // MariaDB returns "YYYY-MM-DD HH:mm:ss" or "YYYY-MM-DD HH:mm:ss.ffffff" in UTC
  const normalized = str.replace(' ', 'T') + 'Z';
  const ms = Date.parse(normalized);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : str;
}

function serializeValue(meta: TableMeta, col: string, value: unknown): unknown {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (meta.booleans.includes(col)) {
    return value ? 1 : 0;
  }
  if (meta.jsons.includes(col)) {
    return typeof value === 'string' ? value : JSON.stringify(value);
  }
  if (meta.datetimes.includes(col)) {
    return toMariaDatetime(value);
  }
  if (meta.dates.includes(col)) {
    const str = value instanceof Date ? value.toISOString() : String(value);
    return str.slice(0, 10);
  }
  if (value instanceof Date) {
    return toMariaDatetime(value);
  }
  return value;
}

function deserializeRow(meta: TableMeta, raw: Row): Row {
  const row: Row = {};
  for (const [col, val] of Object.entries(raw)) {
    if (val === null || val === undefined) {
      row[col] = null;
    } else if (meta.booleans.includes(col)) {
      row[col] = val === 1 || val === true || val === '1';
    } else if (meta.jsons.includes(col)) {
      if (typeof val === 'string') {
        try {
          row[col] = JSON.parse(val);
        } catch {
          row[col] = val;
        }
      } else {
        row[col] = val;
      }
    } else if (meta.datetimes.includes(col)) {
      row[col] = fromMariaDatetime(val);
    } else if (meta.dates.includes(col)) {
      row[col] = val instanceof Date ? val.toISOString().slice(0, 10) : String(val).slice(0, 10);
    } else if (meta.numbers.includes(col)) {
      row[col] = typeof val === 'string' ? Number(val) : val;
    } else {
      row[col] = val;
    }
  }
  return row;
}

function mapMysqlError(err: unknown): DbError {
  const e = err as { code?: string; errno?: number; message?: string };
  if (e?.errno === 1062 || e?.code === 'ER_DUP_ENTRY') {
    return { code: '23505', message: e.message || 'Duplicate key violation' };
  }
  if (e?.errno === 1452 || e?.code === 'ER_NO_REFERENCED_ROW_2') {
    return { code: '23503', message: e.message || 'Foreign key violation' };
  }
  if (e?.errno === 4025 || e?.code === 'ER_CHECK_CONSTRAINT_VIOLATED') {
    return { code: '23514', message: e.message || 'Check constraint violation' };
  }
  return { code: e?.code, message: e?.message || 'Database error' };
}

function splitTopLevel(input: string, sep = ','): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = '';
  for (const ch of input) {
    if (ch === '(') depth++;
    else if (ch === ')') depth = Math.max(0, depth - 1);
    if (ch === sep && depth === 0) {
      if (cur.trim()) out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

function parseSelectString(raw?: string): ParsedSelect {
  if (!raw || raw.trim() === '*') {
    return { columns: '*', embeds: [] };
  }
  const parts = splitTopLevel(raw, ',');
  const columns: string[] = [];
  const embeds: ParsedEmbed[] = [];
  let hasStar = false;

  for (const part of parts) {
    const embedMatch = /^(?:(\w+):)?(\w+)(?:!(\w+))?\(([\s\S]+)\)$/.exec(part);
    if (embedMatch) {
      const [, alias, targetTable, fkHint, innerSelect] = embedMatch;
      embeds.push({
        alias: alias || targetTable,
        targetTable,
        fkHint: fkHint || null,
        innerSelect: innerSelect.trim(),
      });
    } else if (part === '*') {
      hasStar = true;
    } else {
      columns.push(part.trim());
    }
  }
  return { columns: hasStar ? '*' : columns, embeds };
}

function parseFilterExpr(meta: TableMeta, expr: string): Filter {
  const trimmed = expr.trim();
  const groupMatch = /^(and|or)\(([\s\S]+)\)$/i.exec(trimmed);
  if (groupMatch) {
    const op = groupMatch[1].toUpperCase();
    const parts = splitTopLevel(groupMatch[2], ',').map((p) => parseFilterExpr(meta, p));
    return {
      sql: `(${parts.map((p) => p.sql).join(` ${op} `)})`,
      params: parts.flatMap((p) => p.params),
    };
  }
  const dot1 = trimmed.indexOf('.');
  if (dot1 <= 0) throw new Error(`Invalid filter expression: ${trimmed}`);
  const col = trimmed.slice(0, dot1);
  const rest = trimmed.slice(dot1 + 1);
  const dot2 = rest.indexOf('.');
  if (dot2 <= 0) throw new Error(`Invalid filter expression: ${trimmed}`);
  const op = rest.slice(0, dot2).toLowerCase();
  const rawVal = rest.slice(dot2 + 1);
  const colSql = assertCol(meta, col);

  switch (op) {
    case 'is':
      if (rawVal === 'null') return { sql: `${colSql} IS NULL`, params: [] };
      if (rawVal === 'true') return { sql: `${colSql} = 1`, params: [] };
      if (rawVal === 'false') return { sql: `${colSql} = 0`, params: [] };
      throw new Error(`Unsupported IS value: ${rawVal}`);
    case 'eq':
      return { sql: `${colSql} = ?`, params: [serializeValue(meta, col, rawVal)] };
    case 'neq':
      return { sql: `${colSql} <> ?`, params: [serializeValue(meta, col, rawVal)] };
    case 'gt':
      return { sql: `${colSql} > ?`, params: [serializeValue(meta, col, rawVal)] };
    case 'gte':
      return { sql: `${colSql} >= ?`, params: [serializeValue(meta, col, rawVal)] };
    case 'lt':
      return { sql: `${colSql} < ?`, params: [serializeValue(meta, col, rawVal)] };
    case 'lte':
      return { sql: `${colSql} <= ?`, params: [serializeValue(meta, col, rawVal)] };
    case 'like':
    case 'ilike':
      return { sql: `${colSql} LIKE ?`, params: [rawVal] };
    default:
      throw new Error(`Unsupported filter operator in expression: ${op}`);
  }
}

function findFkForEmbed(meta: TableMeta, embed: ParsedEmbed): { col: string; refTable: string; refCol: string } {
  const candidates = meta.fks.filter((f) => f.refTable === embed.targetTable);
  if (candidates.length === 1) return candidates[0];
  if (embed.fkHint) {
    const byName = candidates.find((f) => f.name === embed.fkHint);
    if (byName) return byName;
    const byCol = candidates.find((f) => embed.fkHint!.includes(`_${f.col}_`) || embed.fkHint!.endsWith(`_${f.col}_fkey`));
    if (byCol) return byCol;
  }
  if (candidates.length > 0) return candidates[0];
  throw new Error(`No foreign key from table to "${embed.targetTable}"`);
}

function nowUtcDatetime(): string {
  return toMariaDatetime(new Date())!;
}

type Runner = mysql.Pool | mysql.PoolConnection;

class MariaQueryBuilder implements PromiseLike<QueryResult<any>> {
  private op: 'select' | 'insert' | 'update' | 'upsert' | 'delete' = 'select';
  private selectRaw = '*';
  private selectOpts: { count?: 'exact'; head?: boolean } = {};
  private wantsReturn = false;
  private payload: Row | Row[] | null = null;
  private upsertOptions: { onConflict?: string; ignoreDuplicates?: boolean } = {};
  private filters: Filter[] = [];
  private orders: Array<{ col: string; asc: boolean; nullsFirst?: boolean }> = [];
  private limitCount: number | null = null;
  private offsetCount: number | null = null;
  private mode: 'many' | 'single' | 'maybeSingle' = 'many';

  constructor(
    private readonly pool: Runner,
    private readonly table: string,
  ) {
    getTableMeta(table);
  }

  select(columns = '*', options?: { count?: 'exact'; head?: boolean }) {
    if (this.op === 'select') {
      this.selectRaw = columns;
      if (options) this.selectOpts = options;
    } else {
      this.wantsReturn = true;
      this.selectRaw = columns;
    }
    return this;
  }

  insert(values: Row | Row[]) {
    this.op = 'insert';
    this.payload = values;
    return this;
  }

  update(values: Row) {
    this.op = 'update';
    this.payload = values;
    return this;
  }

  upsert(values: Row | Row[], options?: { onConflict?: string; ignoreDuplicates?: boolean }) {
    this.op = 'upsert';
    this.payload = values;
    if (options) this.upsertOptions = options;
    return this;
  }

  delete() {
    this.op = 'delete';
    return this;
  }

  eq(col: string, val: unknown) {
    const meta = getTableMeta(this.table);
    this.filters.push({ sql: `${assertCol(meta, col)} = ?`, params: [serializeValue(meta, col, val)] });
    return this;
  }

  neq(col: string, val: unknown) {
    const meta = getTableMeta(this.table);
    this.filters.push({ sql: `${assertCol(meta, col)} <> ?`, params: [serializeValue(meta, col, val)] });
    return this;
  }

  gt(col: string, val: unknown) {
    const meta = getTableMeta(this.table);
    this.filters.push({ sql: `${assertCol(meta, col)} > ?`, params: [serializeValue(meta, col, val)] });
    return this;
  }

  gte(col: string, val: unknown) {
    const meta = getTableMeta(this.table);
    this.filters.push({ sql: `${assertCol(meta, col)} >= ?`, params: [serializeValue(meta, col, val)] });
    return this;
  }

  lt(col: string, val: unknown) {
    const meta = getTableMeta(this.table);
    this.filters.push({ sql: `${assertCol(meta, col)} < ?`, params: [serializeValue(meta, col, val)] });
    return this;
  }

  lte(col: string, val: unknown) {
    const meta = getTableMeta(this.table);
    this.filters.push({ sql: `${assertCol(meta, col)} <= ?`, params: [serializeValue(meta, col, val)] });
    return this;
  }

  in(col: string, vals: unknown[]) {
    const meta = getTableMeta(this.table);
    if (!Array.isArray(vals) || vals.length === 0) {
      this.filters.push({ sql: '1 = 0', params: [] });
      return this;
    }
    const placeholders = vals.map(() => '?').join(', ');
    this.filters.push({
      sql: `${assertCol(meta, col)} IN (${placeholders})`,
      params: vals.map((v) => serializeValue(meta, col, v)),
    });
    return this;
  }

  is(col: string, val: null | boolean) {
    const meta = getTableMeta(this.table);
    const colSql = assertCol(meta, col);
    if (val === null) this.filters.push({ sql: `${colSql} IS NULL`, params: [] });
    else this.filters.push({ sql: `${colSql} = ?`, params: [val ? 1 : 0] });
    return this;
  }

  not(col: string, operator: string, val: unknown) {
    const meta = getTableMeta(this.table);
    const colSql = assertCol(meta, col);
    const op = operator.toLowerCase();
    if (op === 'is' && val === null) {
      this.filters.push({ sql: `${colSql} IS NOT NULL`, params: [] });
    } else if (op === 'eq') {
      this.filters.push({ sql: `${colSql} <> ?`, params: [serializeValue(meta, col, val)] });
    } else if (op === 'in' && Array.isArray(val) && val.length > 0) {
      this.filters.push({
        sql: `${colSql} NOT IN (${val.map(() => '?').join(', ')})`,
        params: val.map((v) => serializeValue(meta, col, v)),
      });
    } else {
      throw new Error(`Unsupported NOT operator: ${operator}`);
    }
    return this;
  }

  or(expr: string) {
    const meta = getTableMeta(this.table);
    const branches = splitTopLevel(expr, ',').map((p) => parseFilterExpr(meta, p));
    if (branches.length > 0) {
      this.filters.push({
        sql: `(${branches.map((b) => b.sql).join(' OR ')})`,
        params: branches.flatMap((b) => b.params),
      });
    }
    return this;
  }

  like(col: string, pattern: string) {
    const meta = getTableMeta(this.table);
    this.filters.push({ sql: `${assertCol(meta, col)} LIKE ?`, params: [pattern] });
    return this;
  }

  ilike(col: string, pattern: string) {
    const meta = getTableMeta(this.table);
    this.filters.push({ sql: `LOWER(${assertCol(meta, col)}) LIKE LOWER(?)`, params: [pattern] });
    return this;
  }

  order(col: string, opts?: { ascending?: boolean; nullsFirst?: boolean }) {
    getTableMeta(this.table);
    this.orders.push({
      col,
      asc: opts?.ascending !== false,
      nullsFirst: opts?.nullsFirst,
    });
    return this;
  }

  limit(n: number) {
    this.limitCount = Math.max(0, Math.floor(n));
    return this;
  }

  range(from: number, to: number) {
    const start = Math.max(0, Math.floor(from));
    const end = Math.max(start, Math.floor(to));
    this.offsetCount = start;
    this.limitCount = end - start + 1;
    return this;
  }

  single() {
    this.mode = 'single';
    return this;
  }

  maybeSingle() {
    this.mode = 'maybeSingle';
    return this;
  }

  overrideTypes() {
    return this;
  }

  private buildWhere(): Filter {
    if (!this.filters.length) return { sql: '', params: [] };
    return {
      sql: ' WHERE ' + this.filters.map((f) => f.sql).join(' AND '),
      params: this.filters.flatMap((f) => f.params),
    };
  }

  private buildOrderBy(meta: TableMeta): string {
    if (!this.orders.length) return '';
    const clauses = this.orders.map((o) => {
      const colSql = assertCol(meta, o.col);
      const dir = o.asc ? 'ASC' : 'DESC';
      if (o.nullsFirst === false) {
        return `(${colSql} IS NULL) ASC, ${colSql} ${dir}`;
      }
      if (o.nullsFirst === true) {
        return `(${colSql} IS NULL) DESC, ${colSql} ${dir}`;
      }
      return `${colSql} ${dir}`;
    });
    return ' ORDER BY ' + clauses.join(', ');
  }

  private async resolveEmbeds(table: string, rows: Row[], parsed: ParsedSelect): Promise<Row[]> {
    if (!rows.length || !parsed.embeds.length) return rows;
    const meta = getTableMeta(table);

    for (const embed of parsed.embeds) {
      const fk = findFkForEmbed(meta, embed);
      const targetMeta = getTableMeta(embed.targetTable);
      const innerParsed = parseSelectString(embed.innerSelect);
      const refIds = [...new Set(rows.map((r) => r[fk.col]).filter((v) => v !== null && v !== undefined))];
      if (!refIds.length) {
        for (const row of rows) row[embed.alias] = null;
        continue;
      }

      const needCols = innerParsed.columns === '*'
        ? '*'
        : [...new Set([fk.refCol, ...innerParsed.columns, ...innerParsed.embeds.map((e) => findFkForEmbed(targetMeta, e).col)])]
            .map((c) => assertCol(targetMeta, c))
            .join(', ');

      const placeholders = refIds.map(() => '?').join(', ');
      const [rawTargets] = await this.pool.query(
        `SELECT ${needCols} FROM \`${embed.targetTable}\` WHERE \`${fk.refCol}\` IN (${placeholders})`,
        refIds,
      );
      const deserialized = (rawTargets as Row[]).map((r) => deserializeRow(targetMeta, r));
      const enriched = await this.resolveEmbeds(embed.targetTable, deserialized, innerParsed);
      const byId = new Map<unknown, Row>();
      for (const item of enriched) byId.set(item[fk.refCol], item);

      for (const row of rows) {
        const keyVal = row[fk.col];
        const found = keyVal !== null && keyVal !== undefined ? byId.get(keyVal) ?? null : null;
        if (!found) {
          row[embed.alias] = null;
        } else if (innerParsed.columns === '*') {
          row[embed.alias] = found;
        } else {
          const picked: Row = {};
          for (const c of innerParsed.columns) picked[c] = found[c] ?? null;
          for (const sub of innerParsed.embeds) picked[sub.alias] = found[sub.alias] ?? null;
          row[embed.alias] = picked;
        }
      }
    }
    return rows;
  }

  private finalizeRows(rows: Row[]): QueryResult<any> {
    if (this.mode === 'single') {
      if (rows.length !== 1) {
        return { data: null, error: { code: 'PGRST116', message: rows.length === 0 ? 'Row not found' : 'Multiple rows returned' } };
      }
      return { data: rows[0], error: null };
    }
    if (this.mode === 'maybeSingle') {
      if (rows.length > 1) {
        return { data: null, error: { code: 'PGRST116', message: 'Multiple rows returned' } };
      }
      return { data: rows[0] ?? null, error: null };
    }
    return { data: rows, error: null };
  }

  private async runSelect(): Promise<QueryResult<any>> {
    const meta = getTableMeta(this.table);
    const parsed = parseSelectString(this.selectRaw);
    const where = this.buildWhere();

    let count: number | null = null;
    if (this.selectOpts.count === 'exact') {
      const [countRows] = await this.pool.query(
        `SELECT COUNT(*) AS cnt FROM \`${this.table}\`${where.sql}`,
        where.params,
      );
      count = Number((countRows as Row[])[0]?.cnt ?? 0);
      if (this.selectOpts.head) {
        return { data: null, error: null, count };
      }
    }

    const selectCols = parsed.columns === '*'
      ? '*'
      : [...new Set([
          ...parsed.columns,
          ...parsed.embeds.map((e) => findFkForEmbed(meta, e).col),
        ])].map((c) => assertCol(meta, c)).join(', ');

    let sql = `SELECT ${selectCols} FROM \`${this.table}\`${where.sql}${this.buildOrderBy(meta)}`;
    const params = [...where.params];
    if (this.limitCount !== null) {
      sql += ' LIMIT ?';
      params.push(this.limitCount);
      if (this.offsetCount !== null) {
        sql += ' OFFSET ?';
        params.push(this.offsetCount);
      }
    } else if (this.offsetCount !== null) {
      sql += ' LIMIT 18446744073709551615 OFFSET ?';
      params.push(this.offsetCount);
    }

    const [rawRows] = await this.pool.query(sql, params);
    const rows = (rawRows as Row[]).map((r) => deserializeRow(meta, r));
    await this.resolveEmbeds(this.table, rows, parsed);

    if (parsed.columns !== '*' && parsed.embeds.length > 0) {
      const keep = new Set([...parsed.columns, ...parsed.embeds.map((e) => e.alias)]);
      for (const row of rows) {
        for (const key of Object.keys(row)) {
          if (!keep.has(key)) delete row[key];
        }
      }
    }

    const result = this.finalizeRows(rows);
    if (this.selectOpts.count === 'exact') result.count = count;
    return result;
  }

  private async fetchByRowsKeys(meta: TableMeta, rows: Row[]): Promise<Row[]> {
    if (!rows.length) return [];
    const parsed = parseSelectString(this.selectRaw);
    const cols = parsed.columns === '*' ? '*' : parsed.columns.map((c) => assertCol(meta, c)).join(', ');

    if (meta.pk.length === 1) {
      const pkCol = meta.pk[0];
      const ids = rows.map((r) => r[pkCol]).filter((v) => v !== undefined && v !== null);
      if (!ids.length) return [];
      const [fetched] = await this.pool.query(
        `SELECT ${cols} FROM \`${this.table}\` WHERE \`${pkCol}\` IN (${ids.map(() => '?').join(', ')})`,
        ids,
      );
      const out = (fetched as Row[]).map((r) => deserializeRow(meta, r));
      await this.resolveEmbeds(this.table, out, parsed);
      return out;
    }

    // Composite PK lookup
    const orClauses: string[] = [];
    const params: unknown[] = [];
    for (const r of rows) {
      orClauses.push('(' + meta.pk.map((k) => `\`${k}\` = ?`).join(' AND ') + ')');
      for (const k of meta.pk) params.push(serializeValue(meta, k, r[k]));
    }
    const [fetched] = await this.pool.query(
      `SELECT ${cols} FROM \`${this.table}\` WHERE ${orClauses.join(' OR ')}`,
      params,
    );
    const out = (fetched as Row[]).map((r) => deserializeRow(meta, r));
    await this.resolveEmbeds(this.table, out, parsed);
    return out;
  }

  private prepareInsertRows(meta: TableMeta, input: Row | Row[]): Row[] {
    const arr = Array.isArray(input) ? input : [input];
    return arr.map((orig) => {
      const copy: Row = { ...orig };
      if (meta.autoUuid && (copy.id === undefined || copy.id === null || copy.id === '')) {
        copy.id = crypto.randomUUID();
      }
      // Columns that had Postgres DEFAULT now() + interval expressions
      if (this.table === 'live_screen_sessions') {
        if (!copy.expires_at) copy.expires_at = new Date(Date.now() + 2 * 60 * 1000).toISOString();
        if (!copy.viewer_until) copy.viewer_until = new Date(Date.now() + 20 * 1000).toISOString();
      }
      if (this.table === 'chat_pending_uploads' && !copy.expires_at) {
        copy.expires_at = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();
      }
      return copy;
    });
  }

  private async runInsert(isUpsert: boolean): Promise<QueryResult<any>> {
    const meta = getTableMeta(this.table);
    const prepared = this.prepareInsertRows(meta, (this.payload ?? []) as Row | Row[]);
    if (!prepared.length) return this.finalizeRows([]);

    const allCols = [...new Set(prepared.flatMap((r) => Object.keys(r)).filter((c) => meta.cols.includes(c)))];
    if (!allCols.length) return { data: null, error: { message: 'No valid columns provided' } };

    const colSql = allCols.map((c) => `\`${c}\``).join(', ');
    const rowPlaceholders = prepared.map(() => `(${allCols.map(() => '?').join(', ')})`).join(', ');
    const params: unknown[] = [];
    for (const row of prepared) {
      for (const col of allCols) {
        params.push(row[col] === undefined ? null : serializeValue(meta, col, row[col]));
      }
    }

    let sql = '';
    if (isUpsert) {
      if (this.upsertOptions.ignoreDuplicates) {
        sql = `INSERT IGNORE INTO \`${this.table}\` (${colSql}) VALUES ${rowPlaceholders}`;
      } else {
        const conflictCols = new Set(
          (this.upsertOptions.onConflict ? this.upsertOptions.onConflict.split(',') : meta.pk)
            .map((c) => c.trim())
            .filter(Boolean),
        );
        const updatable = allCols.filter((c) => !conflictCols.has(c) && !meta.pk.includes(c));
        if (updatable.length > 0) {
          const assignments = updatable.map((c) => `\`${c}\` = VALUES(\`${c}\`)`).join(', ');
          sql = `INSERT INTO \`${this.table}\` (${colSql}) VALUES ${rowPlaceholders} ON DUPLICATE KEY UPDATE ${assignments}`;
        } else {
          sql = `INSERT IGNORE INTO \`${this.table}\` (${colSql}) VALUES ${rowPlaceholders}`;
        }
      }
    } else {
      sql = `INSERT INTO \`${this.table}\` (${colSql}) VALUES ${rowPlaceholders}`;
    }

    await this.pool.query(sql, params);

    if (!this.wantsReturn) return { data: null, error: null };

    // For upsert with non-PK onConflict, re-query by conflict columns so we get the real existing PK back
    if (isUpsert && this.upsertOptions.onConflict) {
      const conflictCols = this.upsertOptions.onConflict.split(',').map((c) => c.trim()).filter((c) => meta.cols.includes(c));
      if (conflictCols.length > 0) {
        const orClauses: string[] = [];
        const fetchParams: unknown[] = [];
        for (const row of prepared) {
          if (conflictCols.every((c) => row[c] !== undefined && row[c] !== null)) {
            orClauses.push('(' + conflictCols.map((c) => `\`${c}\` = ?`).join(' AND ') + ')');
            for (const c of conflictCols) fetchParams.push(serializeValue(meta, c, row[c]));
          }
        }
        if (orClauses.length > 0) {
          const parsed = parseSelectString(this.selectRaw);
          const cols = parsed.columns === '*' ? '*' : parsed.columns.map((c) => assertCol(meta, c)).join(', ');
          const [fetched] = await this.pool.query(
            `SELECT ${cols} FROM \`${this.table}\` WHERE ${orClauses.join(' OR ')}`,
            fetchParams,
          );
          const out = (fetched as Row[]).map((r) => deserializeRow(meta, r));
          await this.resolveEmbeds(this.table, out, parsed);
          return this.finalizeRows(out);
        }
      }
    }

    const returned = await this.fetchByRowsKeys(meta, prepared);
    return this.finalizeRows(returned);
  }

  private async runUpdate(): Promise<QueryResult<any>> {
    const meta = getTableMeta(this.table);
    const patch = (this.payload ?? {}) as Row;
    const cols = Object.keys(patch).filter((c) => meta.cols.includes(c) && patch[c] !== undefined);
    if (!cols.length) return this.wantsReturn ? this.finalizeRows([]) : { data: null, error: null };

    const where = this.buildWhere();
    let targetKeys: Row[] = [];
    if (this.wantsReturn) {
      const pkCols = meta.pk.map((k) => `\`${k}\``).join(', ');
      const [found] = await this.pool.query(
        `SELECT ${pkCols} FROM \`${this.table}\`${where.sql}`,
        where.params,
      );
      targetKeys = found as Row[];
      if (!targetKeys.length) return this.finalizeRows([]);
    }

    const setSql = cols.map((c) => `\`${c}\` = ?`).join(', ');
    const setParams = cols.map((c) => serializeValue(meta, c, patch[c]));
    await this.pool.query(
      `UPDATE \`${this.table}\` SET ${setSql}${where.sql}`,
      [...setParams, ...where.params],
    );

    if (!this.wantsReturn) return { data: null, error: null };
    const returned = await this.fetchByRowsKeys(meta, targetKeys);
    return this.finalizeRows(returned);
  }

  private async runDelete(): Promise<QueryResult<any>> {
    const meta = getTableMeta(this.table);
    const where = this.buildWhere();
    let preFetched: Row[] = [];
    if (this.wantsReturn) {
      const parsed = parseSelectString(this.selectRaw);
      const cols = parsed.columns === '*' ? '*' : parsed.columns.map((c) => assertCol(meta, c)).join(', ');
      const [found] = await this.pool.query(
        `SELECT ${cols} FROM \`${this.table}\`${where.sql}`,
        where.params,
      );
      preFetched = (found as Row[]).map((r) => deserializeRow(meta, r));
      await this.resolveEmbeds(this.table, preFetched, parsed);
    }

    await this.pool.query(`DELETE FROM \`${this.table}\`${where.sql}`, where.params);
    return this.wantsReturn ? this.finalizeRows(preFetched) : { data: null, error: null };
  }

  async execute(): Promise<QueryResult<any>> {
    try {
      switch (this.op) {
        case 'select':
          return await this.runSelect();
        case 'insert':
          return await this.runInsert(false);
        case 'upsert':
          return await this.runInsert(true);
        case 'update':
          return await this.runUpdate();
        case 'delete':
          return await this.runDelete();
      }
    } catch (err) {
      return { data: null, error: mapMysqlError(err) };
    }
  }

  then<TResult1 = QueryResult<any>, TResult2 = never>(
    onfulfilled?: ((value: QueryResult<any>) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): Promise<TResult1 | TResult2> {
    return this.execute().then(onfulfilled, onrejected);
  }
}

export interface MariaDbConfig {
  host: string;
  port: number;
  database: string;
  user: string;
  password: string;
  ssl?: boolean;
  connectionLimit?: number;
}

export function createMariaDbClient(config: MariaDbConfig, storage: StorageAdapter) {
  const pool = mysql.createPool({
    host: config.host,
    port: config.port,
    database: config.database,
    user: config.user,
    password: config.password,
    ssl: config.ssl ? {} : undefined,
    waitForConnections: true,
    connectionLimit: config.connectionLimit ?? 10,
    timezone: 'Z',
    dateStrings: true,
    charset: 'utf8mb4',
  });

  async function runRpc(fn: string, args: Record<string, unknown> = {}): Promise<QueryResult<any>> {
    try {
      if (fn === 'consume_rate_limit' || fn === 'consume_admin_login_attempt') {
        const key = String(args.p_key ?? '');
        const maxAttempts = fn === 'consume_admin_login_attempt' ? 10 : Math.max(1, Number(args.p_max_attempts ?? 10));
        const windowMinutes = fn === 'consume_admin_login_attempt' ? 15 : Math.max(1, Number(args.p_window_minutes ?? 15));
        const conn = await pool.getConnection();
        try {
          await conn.beginTransaction();
          await conn.query(
            `INSERT INTO \`admin_login_limits\` (\`key_hash\`, \`window_started_at\`, \`attempts\`)
             VALUES (?, UTC_TIMESTAMP(6), 1)
             ON DUPLICATE KEY UPDATE
               \`attempts\` = IF(\`window_started_at\` < DATE_SUB(UTC_TIMESTAMP(6), INTERVAL ? MINUTE), 1, \`attempts\` + 1),
               \`window_started_at\` = IF(\`window_started_at\` < DATE_SUB(UTC_TIMESTAMP(6), INTERVAL ? MINUTE), UTC_TIMESTAMP(6), \`window_started_at\`)`,
            [key, windowMinutes, windowMinutes],
          );
          const [rows] = await conn.query(
            'SELECT `attempts` FROM `admin_login_limits` WHERE `key_hash` = ? LIMIT 1',
            [key],
          );
          await conn.commit();
          const attempts = Number((rows as Row[])[0]?.attempts ?? 0);
          return { data: attempts <= maxAttempts, error: null };
        } catch (err) {
          await conn.rollback();
          throw err;
        } finally {
          conn.release();
        }
      }

      if (fn === 'super_dashboard_snapshot') {
        const [orgsRaw] = await pool.query('SELECT * FROM `organizations` ORDER BY `created_at`, `id`');
        const [userStatsRaw] = await pool.query(
          `SELECT \`organization_id\`,
                  SUM(CASE WHEN \`role\` = 'employee' THEN 1 ELSE 0 END) AS total_employees,
                  SUM(CASE WHEN \`role\` = 'employee' AND \`status\` = 'active' THEN 1 ELSE 0 END) AS active_employees
           FROM \`approved_users\`
           WHERE \`role\` IN ('employee', 'admin')
           GROUP BY \`organization_id\``,
        );
        const [adminsRaw] = await pool.query(
          `SELECT \`organization_id\`, \`user_id\`, \`name\`, \`email\`
           FROM \`approved_users\`
           WHERE \`role\` = 'admin' AND \`status\` = 'active'
           ORDER BY \`user_id\``,
        );
        const [trackingRaw] = await pool.query(
          `SELECT \`organization_id\`, COUNT(DISTINCT \`user_id\`) AS active_tracking_users
           FROM \`device_status\`
           WHERE \`status\` = 'monitoring' AND \`last_seen\` > DATE_SUB(UTC_TIMESTAMP(6), INTERVAL 3 MINUTE)
           GROUP BY \`organization_id\``,
        );
        const [storageRaw] = await pool.query(
          `SELECT \`organization_id\`, COUNT(*) AS screenshots_count, COALESCE(SUM(\`size_bytes\`), 0) AS storage_bytes
           FROM \`screenshots\`
           WHERE \`status\` = 'uploaded'
           GROUP BY \`organization_id\``,
        );

        const userStats = new Map<string, Row>((userStatsRaw as Row[]).map((r) => [String(r.organization_id), r]));
        const trackingStats = new Map<string, number>((trackingRaw as Row[]).map((r) => [String(r.organization_id), Number(r.active_tracking_users ?? 0)]));
        const storageStats = new Map<string, Row>((storageRaw as Row[]).map((r) => [String(r.organization_id), r]));
        const adminsByOrg = new Map<string, Row[]>();
        for (const a of adminsRaw as Row[]) {
          const oid = String(a.organization_id);
          if (!adminsByOrg.has(oid)) adminsByOrg.set(oid, []);
          adminsByOrg.get(oid)!.push({ user_id: a.user_id, name: a.name, email: a.email });
        }

        const orgMeta = getTableMeta('organizations');
        let activeOrgs = 0;
        let inactiveOrgs = 0;
        let totalEmployees = 0;
        let activeTrackingUsers = 0;
        let totalStorageBytes = 0;

        const organizations = (orgsRaw as Row[]).map((raw) => {
          const org = deserializeRow(orgMeta, raw);
          const id = String(org.id);
          const us = userStats.get(id);
          const ss = storageStats.get(id);
          const totalEmp = Number(us?.total_employees ?? 0);
          const activeEmp = Number(us?.active_employees ?? 0);
          const activeTrack = trackingStats.get(id) ?? 0;
          const bytes = Number(ss?.storage_bytes ?? 0);
          const shotCount = Number(ss?.screenshots_count ?? 0);
          if (org.status === 'active') activeOrgs++;
          else inactiveOrgs++;
          totalEmployees += totalEmp;
          activeTrackingUsers += activeTrack;
          totalStorageBytes += bytes;
          return {
            ...org,
            admins: adminsByOrg.get(id) ?? [],
            total_employees: totalEmp,
            active_employees: activeEmp,
            active_tracking_users: activeTrack,
            storage_bytes: bytes,
            screenshots_count: shotCount,
          };
        });

        return {
          data: {
            organizations,
            summary: {
              total_organizations: organizations.length,
              active_organizations: activeOrgs,
              inactive_organizations: inactiveOrgs,
              total_employees: totalEmployees,
              active_tracking_users: activeTrackingUsers,
              total_storage_bytes: totalStorageBytes,
            },
          },
          error: null,
        };
      }

      if (fn === 'admin_daily_usage') {
        const orgId = String(args.p_organization_id ?? '');
        const date = String(args.p_date ?? '');
        const [rows] = await pool.query(
          `SELECT l.\`app_name\`, l.\`url\`, l.\`duration_seconds\`
           FROM \`application_logs\` l
           JOIN \`approved_users\` u ON u.\`user_id\` = l.\`user_id\`
           WHERE l.\`organization_id\` = ?
             AND u.\`organization_id\` = ?
             AND u.\`role\` = 'employee'
             AND l.\`local_date\` = ?
             AND l.\`duration_seconds\` > 0`,
          [orgId, orgId, date],
        );
        const appMap = new Map<string, number>();
        const siteMap = new Map<string, number>();
        let totalSeconds = 0;
        let websiteSeconds = 0;
        for (const r of rows as Row[]) {
          const secs = Number(r.duration_seconds ?? 0);
          const app = String(r.app_name ?? '');
          totalSeconds += secs;
          appMap.set(app, (appMap.get(app) ?? 0) + secs);
          if (typeof r.url === 'string' && r.url) {
            const m = /^https?:\/\/([^/?#@]+)(?:[/?#]|$)/i.exec(r.url);
            if (m) {
              const host = m[1].toLowerCase();
              websiteSeconds += secs;
              siteMap.set(host, (siteMap.get(host) ?? 0) + secs);
            }
          }
        }
        const top = (map: Map<string, number>) =>
          [...map.entries()]
            .map(([label, seconds]) => ({ label, seconds }))
            .sort((a, b) => b.seconds - a.seconds || a.label.localeCompare(b.label))
            .slice(0, 5);

        return {
          data: { totalSeconds, websiteSeconds, apps: top(appMap), sites: top(siteMap) },
          error: null,
        };
      }

      if (fn === 'chat_storage_usage') {
        const orgId = String(args.p_organization_id ?? '');
        const [rows] = await pool.query(
          'SELECT COUNT(*) AS file_count, COALESCE(SUM(`file_size`), 0) AS total_bytes FROM `chat_message_attachments` WHERE `organization_id` = ?',
          [orgId],
        );
        const r = (rows as Row[])[0] ?? {};
        return {
          data: [{ file_count: Number(r.file_count ?? 0), total_bytes: Number(r.total_bytes ?? 0) }],
          error: null,
        };
      }

      if (fn === 'review_leave_atomic') {
        const orgId = String(args.p_organization_id ?? '');
        const requestId = String(args.p_request_id ?? '');
        const decision = String(args.p_decision ?? '');
        const actorUserId = String(args.p_actor_user_id ?? '');
        const remarks = args.p_remarks !== undefined && args.p_remarks !== null ? String(args.p_remarks) : null;
        if (decision !== 'approved' && decision !== 'rejected') {
          return { data: null, error: { message: 'Invalid leave decision' } };
        }
        const conn = await pool.getConnection();
        try {
          await conn.beginTransaction();
          const [reqRows] = await conn.query(
            'SELECT * FROM `leave_requests` WHERE `id` = ? AND `organization_id` = ? FOR UPDATE',
            [requestId, orgId],
          );
          const reqRaw = (reqRows as Row[])[0];
          if (!reqRaw) {
            await conn.rollback();
            return { data: null, error: { message: 'LEAVE_NOT_FOUND' } };
          }
          if (reqRaw.status !== 'pending') {
            await conn.rollback();
            return { data: null, error: { message: 'LEAVE_ALREADY_PROCESSED' } };
          }
          const reqYear = Number(String(reqRaw.from_date).slice(0, 4));
          const [ltRows] = await conn.query(
            'SELECT `default_annual_quota` FROM `leave_types` WHERE `id` = ? AND `organization_id` = ? LIMIT 1',
            [reqRaw.leave_type_id, orgId],
          );
          const quota = Number((ltRows as Row[])[0]?.default_annual_quota ?? 0);
          await conn.query(
            `INSERT IGNORE INTO \`leave_balances\` (\`id\`, \`organization_id\`, \`user_id\`, \`leave_type_id\`, \`year\`, \`allocated_days\`, \`used_days\`, \`pending_days\`)
             VALUES (?, ?, ?, ?, ?, ?, 0, 0)`,
            [crypto.randomUUID(), orgId, reqRaw.user_id, reqRaw.leave_type_id, reqYear, quota],
          );
          const totalDays = Number(reqRaw.total_days ?? 0);
          if (decision === 'approved') {
            await conn.query(
              `UPDATE \`leave_balances\`
               SET \`pending_days\` = GREATEST(0, \`pending_days\` - ?),
                   \`used_days\` = \`used_days\` + ?,
                   \`updated_at\` = UTC_TIMESTAMP(6)
               WHERE \`organization_id\` = ? AND \`user_id\` = ? AND \`leave_type_id\` = ? AND \`year\` = ?`,
              [totalDays, totalDays, orgId, reqRaw.user_id, reqRaw.leave_type_id, reqYear],
            );
          } else {
            await conn.query(
              `UPDATE \`leave_balances\`
               SET \`pending_days\` = GREATEST(0, \`pending_days\` - ?),
                   \`updated_at\` = UTC_TIMESTAMP(6)
               WHERE \`organization_id\` = ? AND \`user_id\` = ? AND \`leave_type_id\` = ? AND \`year\` = ?`,
              [totalDays, orgId, reqRaw.user_id, reqRaw.leave_type_id, reqYear],
            );
          }
          await conn.query(
            `UPDATE \`leave_requests\`
             SET \`status\` = ?, \`reviewed_by\` = ?, \`reviewed_at\` = UTC_TIMESTAMP(6), \`remarks\` = ?, \`updated_at\` = UTC_TIMESTAMP(6)
             WHERE \`id\` = ? AND \`organization_id\` = ?`,
            [decision, actorUserId, remarks, requestId, orgId],
          );
          const [updatedRows] = await conn.query(
            'SELECT * FROM `leave_requests` WHERE `id` = ? AND `organization_id` = ? LIMIT 1',
            [requestId, orgId],
          );
          await conn.commit();
          return { data: deserializeRow(getTableMeta('leave_requests'), (updatedRows as Row[])[0]), error: null };
        } catch (err) {
          await conn.rollback();
          throw err;
        } finally {
          conn.release();
        }
      }

      if (fn === 'cleanup_organization_history') {
        const orgId = String(args.p_organization_id ?? '').trim();
        const cutoffIso = String(args.p_cutoff ?? '');
        if (!orgId) return { data: null, error: { message: 'p_organization_id is required' } };
        const cutoff = toMariaDatetime(cutoffIso);
        const lockName = `timetrack_retention:${orgId}`.slice(0, 64);
        const conn = await pool.getConnection();
        try {
          const [lockRows] = await conn.query('SELECT GET_LOCK(?, 0) AS got', [lockName]);
          if (Number((lockRows as Row[])[0]?.got ?? 0) !== 1) {
            return { data: 0, error: null };
          }
          try {
            const [wsRows] = await conn.query(
              'SELECT `timezone` FROM `workspace_settings` WHERE `organization_id` = ? LIMIT 1',
              [orgId],
            );
            const tz = String((wsRows as Row[])[0]?.timezone || 'Asia/Kolkata');
            const cutoffDate = new Intl.DateTimeFormat('en-CA', {
              timeZone: tz,
              year: 'numeric',
              month: '2-digit',
              day: '2-digit',
            }).format(new Date(Date.parse(cutoffIso)));

            let total = 0;
            const runDel = async (sql: string, params: unknown[]) => {
              const [res] = await conn.query(sql, params);
              total += Number((res as mysql.ResultSetHeader).affectedRows ?? 0);
            };
            await runDel('DELETE FROM `employee_audit_logs` WHERE `organization_id` = ? AND `timestamp` < ?', [orgId, cutoff]);
            await runDel('DELETE FROM `time_segments` WHERE `organization_id` = ? AND COALESCE(`end_at`, `start_at`) < ?', [orgId, cutoff]);
            await runDel('DELETE FROM `daily_activities` WHERE `organization_id` = ? AND `local_date` < ?', [orgId, cutoffDate]);
            await runDel("DELETE FROM `attendance_sessions` WHERE `organization_id` = ? AND `status` = 'checked_out' AND `checked_out_at` < ?", [orgId, cutoff]);
            await runDel('DELETE FROM `usb_events` WHERE `organization_id` = ? AND `timestamp` < ?', [orgId, cutoff]);
            await runDel('DELETE FROM `application_logs` WHERE `organization_id` = ? AND `local_date` < ?', [orgId, cutoffDate]);
            await runDel('DELETE FROM `alert_logs` WHERE `organization_id` = ? AND `triggered_at` < ?', [orgId, cutoff]);
            await runDel("DELETE FROM `chat_calls` WHERE `organization_id` = ? AND `status` IN ('ended', 'missed', 'declined') AND COALESCE(`ended_at`, `created_at`) < ?", [orgId, cutoff]);
            await runDel(
              `DELETE FROM \`user_sessions\`
               WHERE \`organization_id\` = ?
                 AND ((\`revoked_at\` IS NOT NULL AND \`revoked_at\` < DATE_SUB(UTC_TIMESTAMP(6), INTERVAL 30 DAY))
                   OR (\`expires_at\` IS NOT NULL AND \`expires_at\` < DATE_SUB(UTC_TIMESTAMP(6), INTERVAL 30 DAY)))`,
              [orgId],
            );
            return { data: total, error: null };
          } finally {
            await conn.query('SELECT RELEASE_LOCK(?)', [lockName]);
          }
        } finally {
          conn.release();
        }
      }

      return { data: null, error: { message: `Unsupported RPC: ${fn}` } };
    } catch (err) {
      return { data: null, error: mapMysqlError(err) };
    }
  }

  async function runMaintenanceTick(): Promise<void> {
    // Replaces pg_cron minute jobs for live_screen_sessions & chat_call_signals
    await pool.query(
      'DELETE FROM `live_screen_sessions` WHERE `expires_at` <= UTC_TIMESTAMP(6) OR `viewer_until` <= UTC_TIMESTAMP(6)',
    );
    await pool.query(
      `DELETE FROM \`chat_call_signals\`
       WHERE (\`consumed_at\` IS NOT NULL AND \`consumed_at\` < DATE_SUB(UTC_TIMESTAMP(6), INTERVAL 2 MINUTE))
          OR \`created_at\` < DATE_SUB(UTC_TIMESTAMP(6), INTERVAL 10 MINUTE)`,
    );
    await pool.query(
      `UPDATE \`chat_calls\`
       SET \`status\` = 'missed', \`ended_at\` = UTC_TIMESTAMP(6), \`end_reason\` = 'timeout', \`updated_at\` = UTC_TIMESTAMP(6)
       WHERE \`status\` = 'ringing' AND \`started_at\` < DATE_SUB(UTC_TIMESTAMP(6), INTERVAL 90 SECOND)`,
    );
    await pool.query(
      `UPDATE \`chat_call_participants\` p
       JOIN \`chat_calls\` c ON c.\`id\` = p.\`call_id\`
       SET p.\`status\` = IF(c.\`status\` = 'missed', 'missed', 'left'),
           p.\`video_enabled\` = 0,
           p.\`screen_sharing\` = 0,
           p.\`left_at\` = COALESCE(p.\`left_at\`, c.\`ended_at\`, UTC_TIMESTAMP(6))
       WHERE c.\`status\` IN ('ended', 'missed', 'declined')
         AND p.\`status\` IN ('ringing', 'joined')`,
    );
  }

  return {
    pool,
    storage,
    from: (table: string) => new MariaQueryBuilder(pool, table),
    rpc: runRpc,
    ping: async () => {
      await pool.query('SELECT 1');
    },
    runMaintenanceTick,
    close: () => pool.end(),
    nowUtcDatetime,
  };
}
