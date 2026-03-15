// TextToSqlService: SQL template execution engine
// Only allows SELECT statements; whitelisted table (configurable, default: 'documents')

export class SqlExecutionError extends Error {
  constructor(message: string, public readonly cause?: unknown) {
    super(message);
    this.name = 'SqlExecutionError';
  }
}

// Generic SQL templates for a documents-based knowledge base
const SQL_TEMPLATES = {
  // Count and stats
  COUNT_ITEMS:            `SELECT COUNT(*) as count FROM documents WHERE 1=1`,
  LIST_BY_CRITERIA:       `SELECT id, title, category, tags, created_at FROM documents WHERE 1=1`,
  ITEM_INFO_LOOKUP:       `SELECT id, title, category, tags, content, created_at FROM documents WHERE id = ?`,
  COLLECTION_INFO_LOOKUP: `SELECT id, name, description, item_count FROM collections WHERE id = ?`,
  RANK_BY_COUNT:          `SELECT category, COUNT(*) as count FROM documents GROUP BY category ORDER BY count DESC LIMIT ?`,
  DISTRIBUTION:           `SELECT category, COUNT(*) as count FROM documents WHERE 1=1 GROUP BY category ORDER BY count DESC`,
  ITEM_FIRST_ENTRY:       `SELECT id, title, category, created_at FROM documents ORDER BY created_at ASC LIMIT 1`,
  LIST_MEDIA:             `SELECT m.id, m.title, m.url, m.media_type FROM media m JOIN document_media dm ON m.id = dm.media_id WHERE dm.document_id = ?`,
  ITEMS_WITH_MEDIA:       `SELECT DISTINCT d.id, d.title, d.category, COUNT(dm.id) as media_count FROM documents d JOIN document_media dm ON d.id = dm.document_id WHERE 1=1 GROUP BY d.id ORDER BY d.title ASC LIMIT ?`,
  // Personal activity (requires user context)
  MY_ITEM_COUNT:          `SELECT COUNT(*) as count FROM user_activity WHERE user_id = ?`,
  MY_ITEM_LIST:           `SELECT d.id, d.title, d.category, ua.activity_date, ua.rating FROM user_activity ua JOIN documents d ON ua.document_id = d.id WHERE ua.user_id = ? ORDER BY ua.activity_date DESC LIMIT ?`,
  MY_HIGHEST_RATED:       `SELECT d.id, d.title, d.category, ua.rating, ua.activity_date FROM user_activity ua JOIN documents d ON ua.document_id = d.id WHERE ua.user_id = ? AND ua.rating IS NOT NULL ORDER BY ua.rating DESC, ua.activity_date DESC LIMIT 1`,
} as const;

export type SqlTemplate = keyof typeof SQL_TEMPLATES;

const SUPPORTED_TEMPLATES = Object.keys(SQL_TEMPLATES) as SqlTemplate[];

export class TextToSqlService {
  constructor(
    private db: D1Database,
    private targetTable: string = 'documents',
  ) {}

  // Main dispatch method: routes to the appropriate query method by template ID
  async execute(
    template: string,
    params: Record<string, unknown>,
  ): Promise<{ rows: Record<string, unknown>[]; template: string }> {
    if (!SUPPORTED_TEMPLATES.includes(template as SqlTemplate)) {
      throw new SqlExecutionError(`Unsupported SQL template: ${template}`);
    }

    try {
      switch (template as SqlTemplate) {
        case 'COUNT_ITEMS':
          return { rows: await this.countItems(params), template };
        case 'LIST_BY_CRITERIA':
          return { rows: await this.listByCriteria(params), template };
        case 'ITEM_INFO_LOOKUP':
          return { rows: await this.itemInfoLookup(params), template };
        case 'COLLECTION_INFO_LOOKUP':
          return { rows: await this.collectionInfoLookup(params), template };
        case 'RANK_BY_COUNT':
          return { rows: await this.rankByCount(params), template };
        case 'DISTRIBUTION':
          return { rows: await this.distribution(params), template };
        case 'ITEM_FIRST_ENTRY':
          return { rows: await this.itemFirstEntry(params), template };
        case 'LIST_MEDIA':
          return { rows: await this.listMedia(params), template };
        case 'ITEMS_WITH_MEDIA':
          return { rows: await this.itemsWithMedia(params), template };
        case 'MY_ITEM_COUNT':
          return { rows: await this.myItemCount(params), template };
        case 'MY_ITEM_LIST':
          return { rows: await this.myItemList(params), template };
        case 'MY_HIGHEST_RATED':
          return { rows: await this.myHighestRated(params), template };
        default:
          throw new SqlExecutionError(`Unsupported SQL template: ${template}`);
      }
    } catch (err) {
      if (err instanceof SqlExecutionError) throw err;
      throw new SqlExecutionError(`SQL execution failed: ${template}`, err);
    }
  }

  // Hybrid candidate query: fetch documents matching filter params (up to 20)
  async queryCandidates(params: Record<string, unknown>): Promise<Record<string, unknown>[]> {
    try {
      const category = params.category as string | undefined;
      const tags = params.tags as string | string[] | undefined;
      const dateFrom = params.date_from as string | undefined;
      const dateTo = params.date_to as string | undefined;

      let sql = `SELECT id, title, category, tags, content FROM ${this.targetTable} WHERE 1=1`;
      const binds: unknown[] = [];

      if (category) {
        sql += ' AND category = ?';
        binds.push(category);
      }
      if (tags) {
        const tagList = Array.isArray(tags) ? tags : [tags];
        for (const tag of tagList.slice(0, 3)) {
          sql += ' AND tags LIKE ?';
          binds.push(`%${tag}%`);
        }
      }
      if (dateFrom) {
        sql += ' AND created_at >= ?';
        binds.push(dateFrom);
      }
      if (dateTo) {
        sql += ' AND created_at <= ?';
        binds.push(dateTo);
      }

      sql += ' ORDER BY created_at DESC LIMIT 20';

      const result = await this.db.prepare(sql).bind(...binds).all<Record<string, unknown>>();
      return result.results || [];
    } catch (err) {
      throw new SqlExecutionError('Candidate query failed', err);
    }
  }

  // Required param validation
  private requireParam(params: Record<string, unknown>, key: string): string {
    const val = params[key];
    if (typeof val !== 'string' || val.trim() === '') {
      throw new SqlExecutionError(`Required parameter missing or invalid: ${key}`);
    }
    return val;
  }

  // Safe numeric param with upper bound
  private safeLimit(params: Record<string, unknown>, key: string, fallback: number, max: number): number {
    const raw = params[key];
    if (raw === undefined || raw === null) return fallback;
    const n = Number(raw);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(Math.max(Math.round(n), 1), max);
  }

  // Date format validation (ISO 8601: YYYY-MM-DD)
  private validateDate(val: string | undefined): string | undefined {
    if (!val) return undefined;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(val)) {
      throw new SqlExecutionError(`Invalid date format: ${val}`);
    }
    return val;
  }

  // Ensure personal templates have a user_id
  private ensureUserId(params: Record<string, unknown>): string {
    const userId = params.user_id as string | undefined;
    if (!userId) throw new Error('LOGIN_REQUIRED');
    return userId;
  }

  // ============================================================
  // Document query templates
  // ============================================================

  private async countItems(params: Record<string, unknown>): Promise<Record<string, unknown>[]> {
    const category = params.category as string | undefined;
    let sql = `SELECT COUNT(*) as count FROM ${this.targetTable}`;
    const binds: unknown[] = [];
    if (category) {
      sql += ' WHERE category = ?';
      binds.push(category);
    }
    const result = await this.db.prepare(sql).bind(...binds).all<Record<string, unknown>>();
    return result.results || [];
  }

  private async listByCriteria(params: Record<string, unknown>): Promise<Record<string, unknown>[]> {
    const category = params.category as string | undefined;
    const dateFrom = this.validateDate(params.date_from as string | undefined);
    const dateTo = this.validateDate(params.date_to as string | undefined);
    const limit = this.safeLimit(params, 'limit', 50, 50);

    let sql = `SELECT id, title, category, tags, created_at FROM ${this.targetTable} WHERE 1=1`;
    const binds: unknown[] = [];

    if (category) {
      sql += ' AND category = ?';
      binds.push(category);
    }
    if (dateFrom) {
      sql += ' AND created_at >= ?';
      binds.push(dateFrom);
    }
    if (dateTo) {
      sql += ' AND created_at <= ?';
      binds.push(dateTo);
    }

    sql += ' ORDER BY created_at DESC LIMIT ?';
    binds.push(limit);

    const result = await this.db.prepare(sql).bind(...binds).all<Record<string, unknown>>();
    return result.results || [];
  }

  private async itemInfoLookup(params: Record<string, unknown>): Promise<Record<string, unknown>[]> {
    const itemId = this.requireParam(params, 'item_id');
    const result = await this.db.prepare(
      `SELECT id, title, category, tags, content, created_at FROM ${this.targetTable} WHERE id = ?`
    ).bind(itemId).all<Record<string, unknown>>();
    return result.results || [];
  }

  private async collectionInfoLookup(params: Record<string, unknown>): Promise<Record<string, unknown>[]> {
    const collectionId = this.requireParam(params, 'collection_id');
    const result = await this.db.prepare(
      'SELECT id, name, description, item_count FROM collections WHERE id = ?'
    ).bind(collectionId).all<Record<string, unknown>>();
    return result.results || [];
  }

  private async rankByCount(params: Record<string, unknown>): Promise<Record<string, unknown>[]> {
    const limit = this.safeLimit(params, 'limit', 10, 50);
    const result = await this.db.prepare(
      `SELECT category, COUNT(*) as count FROM ${this.targetTable} GROUP BY category ORDER BY count DESC LIMIT ?`
    ).bind(limit).all<Record<string, unknown>>();
    return result.results || [];
  }

  private async distribution(params: Record<string, unknown>): Promise<Record<string, unknown>[]> {
    const category = params.category as string | undefined;
    let sql = `SELECT category, COUNT(*) as count FROM ${this.targetTable}`;
    const binds: unknown[] = [];
    if (category) {
      sql += ' WHERE category = ?';
      binds.push(category);
    }
    sql += ' GROUP BY category ORDER BY count DESC';
    const result = await this.db.prepare(sql).bind(...binds).all<Record<string, unknown>>();
    return result.results || [];
  }

  private async itemFirstEntry(params: Record<string, unknown>): Promise<Record<string, unknown>[]> {
    const category = params.category as string | undefined;
    let sql = `SELECT id, title, category, created_at FROM ${this.targetTable}`;
    const binds: unknown[] = [];
    if (category) {
      sql += ' WHERE category = ?';
      binds.push(category);
    }
    sql += ' ORDER BY created_at ASC LIMIT 1';
    const result = await this.db.prepare(sql).bind(...binds).all<Record<string, unknown>>();
    return result.results || [];
  }

  private async listMedia(params: Record<string, unknown>): Promise<Record<string, unknown>[]> {
    const itemId = this.requireParam(params, 'item_id');
    const result = await this.db.prepare(
      'SELECT m.id, m.title, m.url, m.media_type FROM media m JOIN document_media dm ON m.id = dm.media_id WHERE dm.document_id = ? ORDER BY dm.sort_order ASC'
    ).bind(itemId).all<Record<string, unknown>>();
    return result.results || [];
  }

  private async itemsWithMedia(params: Record<string, unknown>): Promise<Record<string, unknown>[]> {
    const category = params.category as string | undefined;
    const limit = this.safeLimit(params, 'limit', 50, 50);

    let sql = `SELECT DISTINCT d.id, d.title, d.category, COUNT(dm.id) as media_count FROM ${this.targetTable} d JOIN document_media dm ON d.id = dm.document_id`;
    const binds: unknown[] = [];
    if (category) {
      sql += ' WHERE d.category = ?';
      binds.push(category);
    }
    sql += ' GROUP BY d.id ORDER BY d.title ASC LIMIT ?';
    binds.push(limit);

    const result = await this.db.prepare(sql).bind(...binds).all<Record<string, unknown>>();
    return result.results || [];
  }

  // ============================================================
  // Personal activity templates
  // ============================================================

  private async myItemCount(params: Record<string, unknown>): Promise<Record<string, unknown>[]> {
    const userId = this.ensureUserId(params);
    const result = await this.db.prepare(
      'SELECT COUNT(*) as count FROM user_activity WHERE user_id = ?'
    ).bind(userId).all<Record<string, unknown>>();
    return result.results || [];
  }

  private async myItemList(params: Record<string, unknown>): Promise<Record<string, unknown>[]> {
    const userId = this.ensureUserId(params);
    const limit = this.safeLimit(params, 'limit', 20, 50);
    const result = await this.db.prepare(
      `SELECT d.id, d.title, d.category, ua.activity_date, ua.rating FROM user_activity ua JOIN ${this.targetTable} d ON ua.document_id = d.id WHERE ua.user_id = ? ORDER BY ua.activity_date DESC LIMIT ?`
    ).bind(userId, limit).all<Record<string, unknown>>();
    return result.results || [];
  }

  private async myHighestRated(params: Record<string, unknown>): Promise<Record<string, unknown>[]> {
    const userId = this.ensureUserId(params);
    const result = await this.db.prepare(
      `SELECT d.id, d.title, d.category, ua.rating, ua.activity_date FROM user_activity ua JOIN ${this.targetTable} d ON ua.document_id = d.id WHERE ua.user_id = ? AND ua.rating IS NOT NULL ORDER BY ua.rating DESC, ua.activity_date DESC LIMIT 1`
    ).bind(userId).all<Record<string, unknown>>();
    return result.results || [];
  }

  // Check if a template is supported
  static isSupported(template: string): boolean {
    return SUPPORTED_TEMPLATES.includes(template as SqlTemplate);
  }

  // Check if a template requires user context (personal activity templates)
  static isPersonalTemplate(template: string): boolean {
    return template.startsWith('MY_');
  }

  // Check if a template requires item validation before execution
  static requiresItemValidation(template: string): boolean {
    return ['ITEM_INFO_LOOKUP', 'LIST_MEDIA', 'ITEM_FIRST_ENTRY'].includes(template);
  }
}
