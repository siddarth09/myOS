/** The database through its REST API with the service key. Every call is limited to one user's rows. */
import { HttpError } from './http.js';

const CHUNK = 200;
const chunks = (list, size) => Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));

/** A list for an in.() filter. */
export const inList = (values) => `in.(${values.map((v) => `"${String(v).replace(/["\\]/g, '')}"`).join(',')})`;

/** @param {string} url @param {string} key service role */
export function restClient(url, key) {
  // The newer secret keys are not JWTs and go in apikey only.
  const auth = { apikey: key, ...(key.startsWith('eyJ') && { Authorization: `Bearer ${key}` }) };
  return async function rest(method, table, filters, { body, prefer } = {}) {
    const res = await fetch(`${url}/rest/v1/${table}?${new URLSearchParams(filters)}`, {
      method, headers: { ...auth, 'Content-Type': 'application/json', ...(prefer && { Prefer: prefer }) }, body: body && JSON.stringify(body), signal: AbortSignal.timeout(20_000),
    });
    const text = await res.text();
    if (!res.ok) {
      let code = '';
      try { code = JSON.parse(text).code; } catch { /* not JSON */ }
      console.error('database refused', method, table, res.status, code); // never the body: it can hold a key
      const old = ['PGRST204', 'PGRST205', '42P01', '42703'].includes(code);
      throw new HttpError(old ? 503 : 502, old ? 'old_schema' : 'database', old
        ? 'Your database is older than this function. Run "supabase db push --remote", then sync again.' : 'The database did not take the update. Try again.');
    }
    return text ? JSON.parse(text) : [];
  };
}

/** @param {ReturnType<typeof restClient>} rest @param {string} userId */
export function userDb(rest, userId) {
  const mine = { user_id: `eq.${userId}` };
  return {
    userId,
    select: (table, filters = {}) => rest('GET', table, { select: '*', ...filters, ...mine }),
    /** Rows of a date column between two days, inclusive. @param {string[]} [ids] rows to include whatever their day */
    async between(table, from, to, ids = []) {
      const range = `date.gte.${from},date.lte.${to}`;
      const out = [];
      for (let offset = 0; ; offset += 1000) {
        const page = await rest('GET', table, {
          select: '*', ...mine, ...(ids.length ? { or: `(and(${range}),id.${inList(ids)})` } : { and: `(${range})` }), order: 'id', limit: '1000', offset: String(offset),
        });
        out.push(...page);
        if (page.length < 1000) return out;
      }
    },
    /** Insert or update by id. The before_write trigger keeps a stored row that was edited later. */
    async upsert(table, rows) {
      const saved = [];
      // PostgREST wants the same columns in every row of one request.
      const shapes = Map.groupBy(rows, (row) => Object.keys(row).sort().join());
      for (const group of shapes.values()) {
        for (const batch of chunks(group, CHUNK)) {
          saved.push(...await rest('POST', table, { on_conflict: 'id' }, { body: batch, prefer: 'resolution=merge-duplicates,return=representation' }));
        }
      }
      return saved;
    },
    patch: (table, filters, values) => rest('PATCH', table, { ...filters, ...mine }, { body: values, prefer: 'return=representation' }),
    /** Change a row only if nobody edited it since it was read. Its edit time stays, so it still counts as imported. */
    patchUnedited(table, row, values) {
      return this.patch(table, { id: `eq.${row.id}`, edited_at: `eq.${row.edited_at}` }, values);
    },
    async removeUnedited(table, rows) {
      for (const row of rows) await this.patchUnedited(table, row, { deleted_at: new Date().toISOString() });
    },
    drop: (table, filters) => rest('DELETE', table, { ...filters, ...mine }, { prefer: 'return=representation' }),
  };
}

export { chunks };
