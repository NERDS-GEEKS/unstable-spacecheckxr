// ═══════════════════════════════════════════════════════════════
// SUPABASE REST CLIENT (no npm package needed — Mattercraft compatible)
// Uses Supabase's PostgREST API directly via fetch()
// ═══════════════════════════════════════════════════════════════

/** Shared Supabase project URL (NavMe Suhas House). POIs Journey features use `pj_*` tables only. */
export const SUPABASE_URL = "https://znfwcohrpkiccibqcfpn.supabase.co";
export const SUPABASE_ANON_KEY =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InpuZndjb2hycGtpY2NpYnFjZnBuIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzEzMDUzNDMsImV4cCI6MjA4Njg4MTM0M30.owUVIY-uz7Cr4p83ZQ88QbsgrUfuZqKRiC7HZFIfoec";
const REST_URL = `${SUPABASE_URL}/rest/v1`;

/** Encode each folder segment for Storage API URLs (keeps `/` between segments). */
export function encodeStorageObjectPath(path: string): string {
  return path
    .split("/")
    .filter((segment) => segment.length > 0)
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}

/** Canonical public URL for a file in a public Supabase Storage bucket. */
export function storagePublicUrl(bucket: string, path: string): string {
  const encodedPath = encodeStorageObjectPath(path);
  return `${SUPABASE_URL}/storage/v1/object/public/${encodeURIComponent(bucket)}/${encodedPath}`;
}

/** Extract object path inside a bucket from a public storage URL or raw storage path. */
export function extractStorageObjectPath(bucket: string, urlOrPath: string): string | null {
  const trimmed = String(urlOrPath || "").trim();
  if (!trimmed) return null;
  if (!/^https?:\/\//i.test(trimmed)) {
    return trimmed.replace(/^\/+/, "");
  }

  const needles = [
    `/storage/v1/object/public/${bucket}/`,
    `/object/public/${bucket}/`,
  ];
  for (const needle of needles) {
    const idx = trimmed.indexOf(needle);
    if (idx >= 0) {
      const raw = trimmed.slice(idx + needle.length).split("?")[0].split("#")[0];
      return raw
        .split("/")
        .filter((segment) => segment.length > 0)
        .map((segment) => {
          try {
            return decodeURIComponent(segment);
          } catch {
            return segment;
          }
        })
        .join("/");
    }
  }
  return null;
}

/**
 * Build a public storage URL for the active Supabase project.
 * Prefer `storagePath`; otherwise parse legacy URLs (other project hosts / stale links).
 */
export function resolveStoragePublicUrl(
  bucket: string,
  storagePath?: string | null,
  fallbackUrl?: string | null,
): string {
  const pathFromField = storagePath ? String(storagePath).trim() : "";
  const parsed = extractStorageObjectPath(bucket, String(fallbackUrl || "").trim());
  const path = pathFromField || parsed || "";
  if (path) return storagePublicUrl(bucket, path);
  return String(fallbackUrl || "").trim();
}

// ─────────────────────────────────────────────────
// Query Builder — mimics the @supabase/supabase-js API
// so all existing code works without changes
// ─────────────────────────────────────────────────

class SupabaseQueryBuilder implements PromiseLike<{ data: any; error: any }> {
  private _table: string;
  private _filters: string[] = [];
  private _selectCols: string = '';
  private _orderStr: string = '';
  private _limitStr: string = '';
  private _method: string = 'GET';
  private _body: any = null;
  private _prefer: string = 'return=representation';
  private _onConflict: string = '';

  constructor(table: string) {
    this._table = table;
  }

  select(columns: string = '*'): this {
    // Only set method to GET if no write method (POST/PATCH) has been set yet.
    // This allows chaining like .insert({...}).select("id") without overriding POST.
    if (this._method === 'GET') {
      this._method = 'GET';
    }
    this._selectCols = columns;
    return this;
  }

  insert(data: any): this {
    this._method = 'POST';
    this._body = data;
    return this;
  }

  update(data: any): this {
    this._method = 'PATCH';
    this._body = data;
    return this;
  }

  upsert(data: any, options?: { onConflict?: string }): this {
    this._method = 'POST';
    this._body = data;
    this._prefer = 'return=representation,resolution=merge-duplicates';
    if (options?.onConflict) {
      this._onConflict = options.onConflict;
    }
    return this;
  }

  delete(): this {
    this._method = 'DELETE';
    return this;
  }

  eq(column: string, value: any): this {
    this._filters.push(`${encodeURIComponent(column)}=eq.${encodeURIComponent(value)}`);
    return this;
  }

  ilike(column: string, value: string): this {
    this._filters.push(`${encodeURIComponent(column)}=ilike.${encodeURIComponent(value)}`);
    return this;
  }

  order(column: string, options?: { ascending?: boolean }): this {
    const dir = options?.ascending === false ? 'desc' : 'asc';
    this._orderStr = `order=${encodeURIComponent(column)}.${dir}`;
    return this;
  }

  limit(count: number): this {
    this._limitStr = `limit=${count}`;
    return this;
  }

  // PromiseLike implementation — allows `await supabase.from(...).select(...)`
  then<TResult1 = { data: any; error: any }, TResult2 = never>(
    onfulfilled?: ((value: { data: any; error: any }) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: any) => TResult2 | PromiseLike<TResult2>) | null
  ): Promise<TResult1 | TResult2> {
    return this._execute().then(onfulfilled, onrejected);
  }

  // ─────────────────────────────────────────────────
  // Execute the actual HTTP request
  // ─────────────────────────────────────────────────
  private async _execute(): Promise<{ data: any; error: any }> {
    try {
      // Build query string
      const parts: string[] = [];

      if (this._selectCols) {
        parts.push(`select=${encodeURIComponent(this._selectCols)}`);
      }
      parts.push(...this._filters);
      if (this._orderStr) parts.push(this._orderStr);
      if (this._limitStr) parts.push(this._limitStr);
      if (this._onConflict) parts.push(`on_conflict=${encodeURIComponent(this._onConflict)}`);

      const queryString = parts.length > 0 ? `?${parts.join('&')}` : '';
      const url = `${REST_URL}/${this._table}${queryString}`;

      const headers: Record<string, string> = {
        'apikey': SUPABASE_ANON_KEY,
        'Authorization': `Bearer ${SUPABASE_ANON_KEY}`,
        'Content-Type': 'application/json',
        'Prefer': this._prefer
      };

      const fetchOptions: RequestInit = {
        method: this._method,
        headers: headers,
      };

      if (this._body && (this._method === 'POST' || this._method === 'PATCH')) {
        fetchOptions.body = JSON.stringify(this._body);
      }

      const response = await fetch(url, fetchOptions);

      if (!response.ok) {
        const errorText = await response.text();
        let errorObj: any;
        try { errorObj = JSON.parse(errorText); } catch { errorObj = { message: errorText }; }
        return {
          data: null,
          error: { message: errorObj.message || errorObj.details || errorText, status: response.status }
        };
      }

      const text = await response.text();
      const data = text ? JSON.parse(text) : null;
      return { data, error: null };

    } catch (e: any) {
      return { data: null, error: { message: e.message || String(e) } };
    }
  }
}

// ─────────────────────────────────────────────────
// Storage client — uploads files to a Supabase Storage bucket
// ─────────────────────────────────────────────────

class SupabaseStorageBucket {
  private _bucket: string;

  constructor(bucket: string) {
    this._bucket = bucket;
  }

  /**
   * Upload a Blob/File to the bucket.
   * Returns { data: { path, publicUrl }, error }
   */
  async upload(
    path: string,
    file: Blob | File,
    options?: { contentType?: string; upsert?: boolean }
  ): Promise<{ data: { path: string; publicUrl: string } | null; error: any }> {
    try {
      const contentType = options?.contentType || (file as File).type || 'application/octet-stream';
      const upsert = options?.upsert ?? false;

      const encodedPath = encodeStorageObjectPath(path);
      const uploadUrl = `${SUPABASE_URL}/storage/v1/object/${encodeURIComponent(this._bucket)}/${encodedPath}`;

      const response = await fetch(uploadUrl, {
        method: upsert ? 'PUT' : 'POST',
        headers: {
          'apikey': SUPABASE_ANON_KEY,
          'Authorization': `Bearer ${SUPABASE_ANON_KEY}`,
          'Content-Type': contentType,
          'x-upsert': String(upsert),
        },
        body: file,
      });

      if (!response.ok) {
        const text = await response.text();
        let err: any;
        try { err = JSON.parse(text); } catch { err = { message: text }; }
        return { data: null, error: { message: err.message || err.error || text, status: response.status } };
      }

      const publicUrl = storagePublicUrl(this._bucket, path);
      return { data: { path, publicUrl }, error: null };

    } catch (e: any) {
      return { data: null, error: { message: e.message || String(e) } };
    }
  }

  /** Get the public URL for a file already in the bucket (no request needed). */
  getPublicUrl(path: string): { data: { publicUrl: string } } {
    return {
      data: {
        publicUrl: storagePublicUrl(this._bucket, path),
      }
    };
  }
}

class SupabaseStorageClient {
  from(bucket: string): SupabaseStorageBucket {
    return new SupabaseStorageBucket(bucket);
  }
}

// ─────────────────────────────────────────────────
// Main client class
// ─────────────────────────────────────────────────
class SupabaseClient {
  readonly storage = new SupabaseStorageClient();

  from(table: string): SupabaseQueryBuilder {
    return new SupabaseQueryBuilder(table);
  }
}

export const supabase = new SupabaseClient();
