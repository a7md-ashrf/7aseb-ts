/**
 * Port of 7aseb-rs/src/data/products.rs
 */
import type { Product, ProductEdit, ProductFilter, ProductImage } from '@shared/domain/product';
import { productFilterDefault } from '@shared/domain/product';
import { ftsQuery, likeContains, normalizeSearch } from '@shared/domain/text';
import { AppError } from '@shared/domain/errors';
import { toBigInt } from '@shared/domain/money';
import { dataUrl } from '../platform/images';
import type { Db } from './db';
import { intToBool, narrowI64 } from './helpers';

const PRODUCT_COLUMNS = `p.id AS id, p.sku AS sku, p.barcode AS barcode, p.name AS name,
    p.description AS description, p.category_id AS category_id,
    c.name AS category_name, p.price_minor AS price_minor, p.discount_price_minor AS discount_price_minor,
    p.cost_minor AS cost_minor, p.stock_qty AS stock_qty,
    p.reorder_level AS reorder_level, p.is_active AS is_active,
    EXISTS(SELECT 1 FROM product_images i WHERE i.product_id = p.id) AS has_image,
    p.created_at AS created_at, p.updated_at AS updated_at`;

interface ProductRow {
  id: number;
  sku: string;
  barcode: string | null;
  name: string;
  description: string;
  category_id: number | null;
  category_name: string | null;
  price_minor: number;
  discount_price_minor: number | null;
  cost_minor: number;
  stock_qty: number;
  reorder_level: number;
  is_active: number;
  has_image: number;
  created_at: number;
  updated_at: number;
}

function mapProduct(row: ProductRow): Product {
  return {
    id: row.id,
    sku: row.sku,
    barcode: row.barcode,
    name: row.name,
    description: row.description,
    category_id: row.category_id,
    category_name: row.category_name,
    price_minor: row.price_minor,
    discount_price_minor: row.discount_price_minor,
    cost_minor: row.cost_minor,
    stock_qty: row.stock_qty,
    reorder_level: row.reorder_level,
    is_active: intToBool(row.is_active),
    has_image: intToBool(row.has_image),
    image_data_url: null,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function baseSelect(): string {
  return `SELECT ${PRODUCT_COLUMNS} FROM products p
         LEFT JOIN categories c ON c.id = p.category_id`;
}

export function find(db: Db, id: number): Product | null {
  const row = db.get<ProductRow>(`${baseSelect()} WHERE p.id = ?1`, id);
  return row ? mapProduct(row) : null;
}

export function findBySku(db: Db, sku: string): Product | null {
  const row = db.get<ProductRow>(`${baseSelect()} WHERE p.sku = ?1`, sku);
  return row ? mapProduct(row) : null;
}

export function findByBarcode(db: Db, barcode: string): Product | null {
  const row = db.get<ProductRow>(`${baseSelect()} WHERE p.barcode = ?1`, barcode);
  return row ? mapProduct(row) : null;
}

export type { ProductFilter };
export { productFilterDefault };

export function list(db: Db, filter: ProductFilter): Product[] {
  let sql = baseSelect();
  const conditions: string[] = [];
  const args: Array<number | string> = [];

  if (filter.only_active) {
    conditions.push('p.is_active = 1');
  }
  if (filter.category_id !== null) {
    conditions.push(`p.category_id = ?${args.length + 1}`);
    args.push(filter.category_id);
  }
  const normalized = normalizeSearch(filter.query);
  if (normalized !== '') {
    conditions.push(
      `(p.search_text LIKE ?${args.length + 1} ESCAPE '\\' OR p.name LIKE ?${args.length + 1} ESCAPE '\\')`,
    );
    args.push(likeContains(normalized));
  }
  if (filter.low_stock) {
    conditions.push('p.is_active = 1 AND p.stock_qty <= p.reorder_level');
  }
  if (conditions.length > 0) {
    sql += ` WHERE ${conditions.join(' AND ')}`;
  }
  sql += ' ORDER BY p.is_active DESC, p.name';
  if (filter.limit > 0) {
    sql += ' LIMIT ?';
    args.push(Math.min(Math.max(filter.limit, 1), 1000));
    sql += ` OFFSET ?${args.length + 1}`;
    args.push(Math.max(filter.offset, 0));
  }

  return db.all<ProductRow>(sql, ...args).map(mapProduct);
}

export function count(db: Db, onlyActive: boolean): number {
  const sql = onlyActive
    ? 'SELECT COUNT(*) AS count FROM products WHERE is_active = 1'
    : 'SELECT COUNT(*) AS count FROM products';
  return db.get<{ count: number }>(sql)?.count ?? 0;
}

/** Cashier search: exact barcode/SKU first, then FTS, then LIKE fallback. */
export function searchForSale(db: Db, query: string, limit: number): Product[] {
  const trimmed = query.trim();
  if (trimmed === '') {
    return [];
  }
  const cappedLimit = Math.min(Math.max(limit, 1), 20);

  const byBarcode = findByBarcode(db, trimmed);
  if (byBarcode && byBarcode.is_active) {
    return [byBarcode];
  }
  const byUpperSku = findBySku(db, trimmed.toUpperCase());
  if (byUpperSku && byUpperSku.is_active) {
    return [byUpperSku];
  }
  const bySku = findBySku(db, trimmed);
  if (bySku && bySku.is_active) {
    return [bySku];
  }

  const normalized = normalizeSearch(trimmed);
  if ([...normalized].length >= 3) {
    const sql = `${baseSelect()} JOIN product_fts f ON f.rowid = p.id
             WHERE product_fts MATCH ?1 AND p.is_active = 1
             ORDER BY (p.stock_qty > 0) DESC, bm25(product_fts), p.name
             LIMIT ?2`;
    const results = db.all<ProductRow>(sql, ftsQuery(normalized), cappedLimit).map(mapProduct);
    if (results.length > 0) {
      return results;
    }
  }

  const prefix = `${normalized
    .replaceAll('\\', '\\\\')
    .replaceAll('%', '\\%')
    .replaceAll('_', '\\_')}%`;
  const sql = `${baseSelect()} WHERE p.is_active = 1 AND p.search_text LIKE ?1 ESCAPE '\\'
         ORDER BY (p.stock_qty > 0) DESC, (p.name LIKE ?2 ESCAPE '\\') DESC, p.name
         LIMIT ?3`;
  return db.all<ProductRow>(sql, likeContains(normalized), prefix, cappedLimit).map(mapProduct);
}

export function existsSku(db: Db, sku: string, exceptId: number | null): boolean {
  const current =
    db.get<{ count: number }>(
      'SELECT COUNT(*) AS count FROM products WHERE sku = ?1 AND (?2 IS NULL OR id <> ?2)',
      sku,
      exceptId,
    )?.count ?? 0;
  const historical =
    db.get<{ count: number }>(
      'SELECT COUNT(*) AS count FROM product_tombstones WHERE sku = ?1',
      sku,
    )?.count ?? 0;
  return current + historical > 0;
}

export function existsBarcode(db: Db, barcode: string, exceptId: number | null): boolean {
  const current =
    db.get<{ count: number }>(
      'SELECT COUNT(*) AS count FROM products WHERE barcode = ?1 AND (?2 IS NULL OR id <> ?2)',
      barcode,
      exceptId,
    )?.count ?? 0;
  const historical =
    db.get<{ count: number }>(
      'SELECT COUNT(*) AS count FROM product_tombstones WHERE barcode = ?1',
      barcode,
    )?.count ?? 0;
  return current + historical > 0;
}

export function nextProductId(db: Db): number {
  const row = db.get<{ last_id: number | bigint }>(
    `UPDATE product_identity_sequence
     SET last_id = MAX(
         last_id + 1,
         (SELECT COALESCE(MAX(id), 0) + 1 FROM products),
         (SELECT COALESCE(MAX(original_product_id), 0) + 1 FROM product_tombstones)
     )
     WHERE singleton = 1 RETURNING last_id`,
  );
  if (!row) {
    throw AppError.new('error.database');
  }
  return Number(row.last_id);
}

export function nextSku(db: Db): string {
  const row = db.get<{ last_id: number | bigint }>(
    'SELECT last_id FROM product_identity_sequence WHERE singleton = 1',
  );
  if (!row) {
    throw AppError.new('error.database');
  }
  let next = toBigInt(row.last_id) + 1n;
  if (next > 9223372036854775807n) {
    throw AppError.new('error.numeric_overflow');
  }
  for (;;) {
    const candidate = `P${next.toString().padStart(6, '0')}`;
    if (!existsSku(db, candidate, null)) {
      return candidate;
    }
    next += 1n;
    if (next > 9223372036854775807n) {
      throw AppError.new('error.numeric_overflow');
    }
  }
}

export interface NewProductRow {
  sku: string;
  barcode: string | null;
  name: string;
  description: string;
  category_id: number | null;
  price_minor: number;
  discount_price_minor: number | null;
  cost_minor: number;
  stock_qty: number;
  reorder_level: number;
  is_active: boolean;
  search_text: string;
}

export function insert(db: Db, product: NewProductRow, now: number): number {
  const id = nextProductId(db);
  db.run(
    `INSERT INTO products(
        id, sku, barcode, name, description, category_id, price_minor,
        discount_price_minor, cost_minor, stock_qty, reorder_level, is_active,
        search_text, created_at, updated_at
     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?14)`,
    id,
    product.sku,
    product.barcode,
    product.name,
    product.description,
    product.category_id,
    product.price_minor,
    product.discount_price_minor,
    product.cost_minor,
    product.stock_qty,
    product.reorder_level,
    product.is_active ? 1 : 0,
    product.search_text,
    now,
  );
  return id;
}

export function update(
  db: Db,
  id: number,
  edit: ProductEdit,
  searchText: string,
  now: number,
): void {
  db.run(
    `UPDATE products SET sku = ?1, barcode = ?2, name = ?3, description = ?4,
     category_id = ?5, price_minor = ?6, discount_price_minor = ?7,
     cost_minor = ?8, reorder_level = ?9, is_active = ?10, search_text = ?11,
     updated_at = ?12 WHERE id = ?13`,
    edit.sku,
    edit.barcode,
    edit.name,
    edit.description,
    edit.category_id,
    edit.price_minor,
    edit.discount_price_minor,
    edit.cost_minor,
    edit.reorder_level,
    edit.is_active ? 1 : 0,
    searchText,
    now,
    id,
  );
}

export function setSearchText(db: Db, id: number, searchText: string): void {
  db.run('UPDATE products SET search_text = ?1 WHERE id = ?2', searchText, id);
}

export function setCost(db: Db, id: number, costMinor: number, now: number): void {
  const changed = db.run(
    'UPDATE products SET cost_minor = ?1, updated_at = ?2 WHERE id = ?3',
    costMinor,
    now,
    id,
  ).changes;
  if (changed !== 1) {
    throw AppError.new('error.product_missing');
  }
}

export function setActive(db: Db, id: number, active: boolean, now: number): void {
  db.run(
    'UPDATE products SET is_active = ?1, updated_at = ?2 WHERE id = ?3',
    active ? 1 : 0,
    now,
    id,
  );
}

/** (id, name, description, sku, barcode, category name) */
export type CategoryProductRow = [number, string, string, string, string | null, string];

export function categoryProducts(db: Db, categoryId: number): CategoryProductRow[] {
  const rows = db.all<{
    id: number;
    name: string;
    description: string;
    sku: string;
    barcode: string | null;
    category_name: string;
  }>(
    `SELECT p.id AS id, p.name AS name, p.description AS description, p.sku AS sku,
            p.barcode AS barcode, COALESCE(c.name, '') AS category_name
     FROM products p LEFT JOIN categories c ON c.id = p.category_id
     WHERE p.category_id = ?1`,
    categoryId,
  );
  return rows.map((row) => [
    row.id,
    row.name,
    row.description,
    row.sku,
    row.barcode,
    row.category_name,
  ]);
}

/**
 * Every product with its category name (empty when uncategorized), used to
 * rebuild the search index without skipping `category_id IS NULL` rows.
 */
export function allProductsForSearch(db: Db): CategoryProductRow[] {
  const rows = db.all<{
    id: number;
    name: string;
    description: string;
    sku: string;
    barcode: string | null;
    category_name: string;
  }>(
    `SELECT p.id AS id, p.name AS name, p.description AS description, p.sku AS sku,
            p.barcode AS barcode, COALESCE(c.name, '') AS category_name
     FROM products p LEFT JOIN categories c ON c.id = p.category_id`,
  );
  return rows.map((row) => [
    row.id,
    row.name,
    row.description,
    row.sku,
    row.barcode,
    row.category_name,
  ]);
}

export function upsertImage(db: Db, productId: number, image: ProductImage, now: number): void {
  db.run(
    `INSERT INTO product_images(product_id, mime_type, bytes, width, height, updated_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6)
     ON CONFLICT(product_id) DO UPDATE SET
         mime_type = excluded.mime_type, bytes = excluded.bytes,
         width = excluded.width, height = excluded.height, updated_at = excluded.updated_at`,
    productId,
    image.mime_type,
    image.bytes,
    image.width,
    image.height,
    now,
  );
}

export function getImage(db: Db, productId: number): ProductImage | null {
  const row = db.get<{
    mime_type: string;
    bytes: Uint8Array;
    width: number;
    height: number;
  }>('SELECT mime_type, bytes, width, height FROM product_images WHERE product_id = ?1', productId);
  if (!row) {
    return null;
  }
  return {
    mime_type: row.mime_type,
    bytes: row.bytes,
    width: row.width,
    height: row.height,
  };
}

/** Load image data URLs for the given products in a single query. */
export function imageDataUrls(db: Db, productIds: number[]): Map<number, string> {
  const map = new Map<number, string>();
  if (productIds.length === 0) {
    return map;
  }
  const placeholders = productIds.map(() => '?').join(',');
  const sql = `SELECT product_id AS product_id, mime_type AS mime_type, bytes AS bytes
               FROM product_images WHERE product_id IN (${placeholders})`;
  const rows = db.all<{
    product_id: number;
    mime_type: string;
    bytes: Uint8Array;
  }>(sql, ...productIds);
  for (const row of rows) {
    map.set(row.product_id, dataUrl(row.mime_type, row.bytes));
  }
  return map;
}

export function deleteImage(db: Db, productId: number): void {
  db.run('DELETE FROM product_images WHERE product_id = ?1', productId);
}

export function insertTombstone(
  db: Db,
  product: Product,
  deletedBy: number,
  now: number,
  reason: string,
  deletionMovementId: number | null,
): void {
  db.run(
    `INSERT INTO product_tombstones(
        original_product_id, sku, barcode, name, deleted_by, deleted_at,
        reason, stock_at_deletion, deletion_movement_id
     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)`,
    product.id,
    product.sku,
    product.barcode,
    product.name,
    deletedBy,
    now,
    reason,
    product.stock_qty,
    deletionMovementId,
  );
}

export function deleteProductRow(db: Db, productId: number): void {
  const changed = db.run('DELETE FROM products WHERE id = ?1', productId).changes;
  if (changed !== 1) {
    throw AppError.new('error.product_missing');
  }
}

export function lowStock(db: Db, limit: number): Product[] {
  const sql = `${baseSelect()} WHERE p.is_active = 1 AND p.stock_qty <= p.reorder_level
         ORDER BY p.stock_qty ASC, p.name LIMIT ?1`;
  return db.all<ProductRow>(sql, Math.min(Math.max(limit, 1), 500)).map(mapProduct);
}

export function lowStockCount(db: Db): number {
  const row = db.get<{ count: number }>(
    'SELECT COUNT(*) AS count FROM products WHERE is_active = 1 AND stock_qty <= reorder_level',
  );
  return row?.count ?? 0;
}

/** Returns [cost_value, retail_value, total_units]. */
export function valuation(db: Db): [number, number, number] {
  // Aggregated with checked BigInt math: SQLite would promote
  // `stock_qty * cost_minor` overflow to REAL and clamp CAST(... AS INTEGER)
  // to i64::MAX. Overflow -> `error.numeric_overflow`.
  const rows = db.all<{
    stock_qty: number | bigint;
    cost_minor: number | bigint;
    retail_minor: number | bigint;
  }>(
    `SELECT stock_qty AS stock_qty, cost_minor AS cost_minor,
            COALESCE(discount_price_minor, price_minor) AS retail_minor
     FROM products WHERE is_active = 1`,
  );

  let costValue = 0n;
  let retailValue = 0n;
  let totalUnits = 0n;
  for (const row of rows) {
    const stock = toBigInt(row.stock_qty);
    costValue += stock * toBigInt(row.cost_minor);
    retailValue += stock * toBigInt(row.retail_minor);
    totalUnits += stock;
  }
  return [narrowI64(costValue), narrowI64(retailValue), narrowI64(totalUnits)];
}
