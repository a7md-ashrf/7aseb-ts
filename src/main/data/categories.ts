/**
 * Port of 7aseb-rs/src/data/categories.rs
 */
import type { Category } from '@shared/domain/product';
import { normalizeSearch } from '@shared/domain/text';
import { AppError } from '@shared/domain/errors';
import type { Db } from './db';
import { intToBool } from './helpers';

const COLUMNS = `c.id AS id, c.name AS name, c.normalized_name AS normalized_name, c.is_active AS is_active,
    (SELECT COUNT(*) FROM products p WHERE p.category_id = c.id AND p.is_active = 1) AS product_count,
    (SELECT COUNT(*) FROM products p WHERE p.category_id = c.id) AS total_product_count`;

interface CategoryRow {
  id: number;
  name: string;
  normalized_name: string;
  is_active: number;
  product_count: number;
  total_product_count: number;
}

function mapCategory(row: CategoryRow): Category {
  return {
    id: row.id,
    name: row.name,
    normalized_name: row.normalized_name,
    is_active: intToBool(row.is_active),
    product_count: row.product_count,
    total_product_count: row.total_product_count,
  };
}

export function list(db: Db, includeInactive: boolean): Category[] {
  const whereClause = includeInactive ? '' : 'WHERE c.is_active = 1';
  const sql = `SELECT ${COLUMNS} FROM categories c ${whereClause} ORDER BY c.name`;
  return db.all<CategoryRow>(sql).map(mapCategory);
}

export function find(db: Db, id: number): Category | null {
  const row = db.get<CategoryRow>(`SELECT ${COLUMNS} FROM categories c WHERE c.id = ?1`, id);
  return row ? mapCategory(row) : null;
}

export function nameTaken(
  db: Db,
  name: string,
  normalized: string,
  exceptId: number | null,
): boolean {
  const row = db.get<{ count: number }>(
    `SELECT COUNT(*) AS count FROM categories
     WHERE (name = ?1 OR normalized_name = ?2) AND (?3 IS NULL OR id <> ?3)`,
    name,
    normalized,
    exceptId,
  );
  return (row?.count ?? 0) > 0;
}

export function insert(db: Db, name: string, now: number): number {
  const normalized = normalizeSearch(name);
  const result = db.run(
    `INSERT INTO categories(name, normalized_name, created_at, updated_at)
     VALUES (?1, ?2, ?3, ?3)`,
    name,
    normalized,
    now,
  );
  return Number(result.lastInsertRowid);
}

export function rename(db: Db, id: number, name: string, now: number): void {
  const normalized = normalizeSearch(name);
  db.run(
    'UPDATE categories SET name = ?1, normalized_name = ?2, updated_at = ?3 WHERE id = ?4',
    name,
    normalized,
    now,
    id,
  );
}

export function setActive(db: Db, id: number, active: boolean, now: number): void {
  db.run(
    'UPDATE categories SET is_active = ?1, updated_at = ?2 WHERE id = ?3',
    active ? 1 : 0,
    now,
    id,
  );
}

export function deleteCategory(db: Db, id: number): void {
  const changed = db.run('DELETE FROM categories WHERE id = ?1', id).changes;
  if (changed !== 1) {
    throw AppError.new('error.category_missing');
  }
}

export function activeProductCount(db: Db, id: number): number {
  const row = db.get<{ count: number }>(
    'SELECT COUNT(*) AS count FROM products WHERE category_id = ?1 AND is_active = 1',
    id,
  );
  return row?.count ?? 0;
}
