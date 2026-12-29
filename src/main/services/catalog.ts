/**
 * Port of 7aseb-rs/src/services/catalog.rs
 */
import { AppError } from '@shared/domain/errors';
import type {
  Category,
  NewProduct,
  Product,
  ProductEdit,
  ProductImage,
} from '@shared/domain/product';
import { validateNewProduct, validateProductEdit } from '@shared/domain/product';
import { normalizeSearch, productSearchText } from '@shared/domain/text';
import type { PurchasePayment } from '@shared/domain/treasury';
import type { Actor } from '@shared/domain/user';
import * as audit from '../data/audit';
import * as categories from '../data/categories';
import type { Db } from '../data/db';
import * as products from '../data/products';
import type { ProductFilter } from '../data/products';
import * as stock from '../data/stock';
import { nowMs } from '../platform/clock';
import { dataUrl, processImage } from '../platform/images';
import { requireCurrentPassword } from './auth';
import type { PasswordHasher } from './password';
import * as purchasesService from './purchases';
import { requireActiveUser, requireAdmin } from './users';

function attachImages(db: Db, list: Product[]): Product[] {
  const ids = list.map((product) => product.id);
  const images = products.imageDataUrls(db, ids);
  for (const product of list) {
    product.image_data_url = images.get(product.id) ?? null;
  }
  return list;
}

function categoryName(db: Db, id: number | null): string | null {
  if (id === null) {
    return null;
  }
  const category = categories.find(db, id);
  return category ? category.name : null;
}

/** An active product may only be assigned to an existing, active category. */
function validateCategory(db: Db, categoryId: number | null, productActive: boolean): void {
  if (categoryId !== null) {
    const category = categories.find(db, categoryId);
    if (!category) {
      throw AppError.new('error.category_missing');
    }
    if (productActive && !category.is_active) {
      throw AppError.new('error.category_inactive');
    }
  }
}

function reindexCategory(tx: Db, categoryId: number): void {
  for (const [id, name, description, sku, barcode, category] of products.categoryProducts(
    tx,
    categoryId,
  )) {
    const text = productSearchText(name, description, sku, barcode, category);
    products.setSearchText(tx, id, text);
  }
}

export function listCategories(db: Db, includeInactive: boolean): Category[] {
  return categories.list(db, includeInactive);
}

export function createCategory(actor: Actor, db: Db, nameInput: string): Category {
  const name = nameInput.trim();
  const count = [...name].length;
  if (count < 2 || count > 60) {
    throw AppError.new('error.category_name');
  }
  const normalized = normalizeSearch(name);
  // Names that normalize to empty (e.g. tatweel/diacritic-only) are rejected.
  if (normalized.trim() === '') {
    throw AppError.new('error.category_name');
  }
  const now = nowMs();
  const id = db.txn((tx) => {
    requireAdmin(tx, actor);
    if (categories.nameTaken(tx, name, normalized, null)) {
      throw AppError.new('error.category_exists');
    }
    const newId = categories.insert(tx, name, now);
    audit.log(
      tx,
      actor.user_id,
      'category_created',
      'category',
      String(newId),
      { name },
      actor.shift_id,
      now,
    );
    return newId;
  });
  const created = categories.find(db, id);
  if (!created) {
    throw AppError.new('error.category_missing');
  }
  return created;
}

export function renameCategory(actor: Actor, db: Db, id: number, nameInput: string): void {
  const name = nameInput.trim();
  const count = [...name].length;
  if (count < 2 || count > 60) {
    throw AppError.new('error.category_name');
  }
  const normalized = normalizeSearch(name);
  if (normalized.trim() === '') {
    throw AppError.new('error.category_name');
  }
  const now = nowMs();
  db.txn((tx) => {
    requireAdmin(tx, actor);
    const existing = categories.find(tx, id);
    if (!existing) {
      throw AppError.new('error.category_missing');
    }
    if (categories.nameTaken(tx, name, normalized, id)) {
      throw AppError.new('error.category_exists');
    }
    categories.rename(tx, id, name, now);
    reindexCategory(tx, id);
    audit.log(
      tx,
      actor.user_id,
      'category_renamed',
      'category',
      String(id),
      { old: existing.name, new: name },
      actor.shift_id,
      now,
    );
  });
}

export function setCategoryActive(actor: Actor, db: Db, id: number, active: boolean): void {
  const now = nowMs();
  db.txn((tx) => {
    requireAdmin(tx, actor);
    const existing = categories.find(tx, id);
    if (!existing) {
      throw AppError.new('error.category_missing');
    }
    if (!active && categories.activeProductCount(tx, id) > 0) {
      throw AppError.new('error.category_has_products');
    }
    categories.setActive(tx, id, active, now);
    audit.log(
      tx,
      actor.user_id,
      active ? 'category_activated' : 'category_deactivated',
      'category',
      String(id),
      { name: existing.name },
      actor.shift_id,
      now,
    );
  });
}

export function listProducts(actor: Actor, db: Db, filter: ProductFilter): Product[] {
  requireActiveUser(db, actor);
  const list = products.list(db, filter);
  return attachImages(db, list);
}

export function findProduct(db: Db, id: number): Product {
  const product = products.find(db, id);
  if (!product) {
    throw AppError.new('error.product_missing');
  }
  const image = products.getImage(db, id);
  product.image_data_url = image ? dataUrl(image.mime_type, image.bytes) : null;
  return product;
}

export function searchForSale(db: Db, query: string): Product[] {
  const list = products.searchForSale(db, query, 10);
  return attachImages(db, list);
}

export function browseForSale(db: Db, categoryId: number | null, limit: number): Product[] {
  const filter: ProductFilter = {
    query: '',
    category_id: categoryId,
    only_active: true,
    low_stock: false,
    limit,
    offset: 0,
  };
  const list = products.list(db, filter);
  return attachImages(db, list);
}

export function createProduct(actor: Actor, db: Db, newProduct: NewProduct): Product {
  return createProductInner(actor, db, newProduct, null);
}

export function createProductFunded(
  actor: Actor,
  db: Db,
  newProduct: NewProduct,
  payments: PurchasePayment[],
): Product {
  return createProductInner(actor, db, newProduct, payments);
}

function createProductInner(
  actor: Actor,
  db: Db,
  input: NewProduct,
  payments: PurchasePayment[] | null,
): Product {
  const newProduct = validateNewProduct(input);
  const now = nowMs();
  const id = db.txn((tx) => {
    requireAdmin(tx, actor);
    const sku = newProduct.sku !== null ? newProduct.sku : products.nextSku(tx);
    if (products.existsSku(tx, sku, null)) {
      throw AppError.new('error.sku_taken');
    }
    if (newProduct.barcode !== null && products.existsBarcode(tx, newProduct.barcode, null)) {
      throw AppError.new('error.barcode_taken');
    }
    validateCategory(tx, newProduct.category_id, newProduct.is_active);
    const category = categoryName(tx, newProduct.category_id);
    const searchText = productSearchText(
      newProduct.name,
      newProduct.description,
      sku,
      newProduct.barcode,
      category,
    );
    const newId = products.insert(
      tx,
      {
        sku,
        barcode: newProduct.barcode,
        name: newProduct.name,
        description: newProduct.description,
        category_id: newProduct.category_id,
        price_minor: newProduct.price_minor,
        discount_price_minor: newProduct.discount_price_minor,
        cost_minor: newProduct.cost_minor,
        stock_qty: 0,
        reorder_level: newProduct.reorder_level,
        is_active: newProduct.is_active,
        search_text: searchText,
      },
      now,
    );
    if (newProduct.initial_stock > 0) {
      if (payments !== null) {
        purchasesService.recordPurchase(
          tx,
          actor,
          actor.shift_id,
          [
            {
              product_id: newId,
              quantity: newProduct.initial_stock,
              unit_cost_minor: newProduct.cost_minor,
            },
          ],
          payments,
          'Initial stock',
          null,
          null,
          null,
          false,
          now,
        );
      } else {
        stock.writeMovement(
          tx,
          newId,
          newProduct.initial_stock,
          'initial',
          null,
          null,
          actor.user_id,
          'رصيد افتتاحي',
          now,
        );
      }
    }
    audit.log(
      tx,
      actor.user_id,
      'product_created',
      'product',
      String(newId),
      {
        sku,
        name: newProduct.name,
        price_minor: newProduct.price_minor,
        discount_price_minor: newProduct.discount_price_minor,
        cost_minor: newProduct.cost_minor,
        initial_stock: newProduct.initial_stock,
      },
      actor.shift_id,
      now,
    );
    return newId;
  });
  return findProduct(db, id);
}

export function updateProduct(actor: Actor, db: Db, id: number, editInput: ProductEdit): Product {
  const edit = validateProductEdit(editInput);
  const now = nowMs();
  db.txn((tx) => {
    requireAdmin(tx, actor);
    const old = products.find(tx, id);
    if (!old) {
      throw AppError.new('error.product_missing');
    }
    if (products.existsSku(tx, edit.sku, id)) {
      throw AppError.new('error.sku_taken');
    }
    if (edit.barcode !== null && products.existsBarcode(tx, edit.barcode, id)) {
      throw AppError.new('error.barcode_taken');
    }
    validateCategory(tx, edit.category_id, edit.is_active);
    const category = categoryName(tx, edit.category_id);
    const searchText = productSearchText(
      edit.name,
      edit.description,
      edit.sku,
      edit.barcode,
      category,
    );
    products.update(tx, id, edit, searchText, now);

    const changes: Record<string, unknown> = {};
    if (old.price_minor !== edit.price_minor) {
      changes.price_old = old.price_minor;
      changes.price_new = edit.price_minor;
    }
    if (old.discount_price_minor !== edit.discount_price_minor) {
      changes.discount_old = old.discount_price_minor;
      changes.discount_new = edit.discount_price_minor;
    }
    if (old.cost_minor !== edit.cost_minor) {
      changes.cost_old = old.cost_minor;
      changes.cost_new = edit.cost_minor;
    }
    if (old.name !== edit.name) {
      changes.name_old = old.name;
      changes.name_new = edit.name;
    }
    if (old.sku !== edit.sku) {
      changes.sku_old = old.sku;
      changes.sku_new = edit.sku;
    }
    if (old.is_active !== edit.is_active) {
      changes.active_old = old.is_active;
      changes.active_new = edit.is_active;
    }
    audit.log(
      tx,
      actor.user_id,
      'product_updated',
      'product',
      String(id),
      changes,
      actor.shift_id,
      now,
    );
  });
  return findProduct(db, id);
}

export function setProductActive(actor: Actor, db: Db, id: number, active: boolean): void {
  const now = nowMs();
  db.txn((tx) => {
    requireAdmin(tx, actor);
    const product = products.find(tx, id);
    if (!product) {
      throw AppError.new('error.product_missing');
    }
    if (active) {
      validateCategory(tx, product.category_id, true);
    }
    products.setActive(tx, id, active, now);
    audit.log(
      tx,
      actor.user_id,
      active ? 'product_activated' : 'product_deactivated',
      'product',
      String(id),
      { name: product.name, sku: product.sku },
      actor.shift_id,
      now,
    );
  });
}

export async function setProductImage(
  actor: Actor,
  db: Db,
  id: number,
  bytes: Uint8Array,
): Promise<string> {
  const processed = await processImage(bytes);
  const now = nowMs();
  const image: ProductImage = {
    mime_type: processed.mime_type,
    bytes: processed.bytes,
    width: processed.width,
    height: processed.height,
  };
  db.txn((tx) => {
    requireAdmin(tx, actor);
    if (products.find(tx, id) === null) {
      throw AppError.new('error.product_missing');
    }
    products.upsertImage(tx, id, image, now);
    audit.log(
      tx,
      actor.user_id,
      'product_image_updated',
      'product',
      String(id),
      { width: processed.width, height: processed.height },
      actor.shift_id,
      now,
    );
  });
  return dataUrl(processed.mime_type, processed.bytes);
}

export function lowStock(actor: Actor, db: Db, limit: number): Product[] {
  requireActiveUser(db, actor);
  return attachImages(db, products.lowStock(db, limit));
}

export function nextSku(db: Db): string {
  return products.nextSku(db);
}

export function rebuildSearchIndex(actor: Actor, db: Db): number {
  const now = nowMs();
  return db.txn((tx) => {
    requireAdmin(tx, actor);
    let count = 0;
    for (const [id, name, description, sku, barcode, category] of products.allProductsForSearch(
      tx,
    )) {
      const categoryArg = category !== '' ? category : null;
      const text = productSearchText(name, description, sku, barcode, categoryArg);
      products.setSearchText(tx, id, text);
      count += 1;
    }
    tx.exec("INSERT INTO product_fts(product_fts) VALUES('rebuild');");
    audit.log(
      tx,
      actor.user_id,
      'search_index_rebuilt',
      'system',
      null,
      { products: count },
      actor.shift_id,
      now,
    );
    return count;
  });
}

function deleteProductInTx(
  tx: Db,
  actor: Actor,
  product: Product,
  reason: string,
  now: number,
): void {
  const productId = product.id;
  if (stock.ledgerMismatches(tx).some((item) => item.product_id === productId)) {
    throw AppError.new('error.product_ledger_mismatch');
  }
  const outstandingRow = tx.get<{ count: number }>(
    `SELECT COALESCE(CAST(SUM(quantity - refunded_quantity) AS INTEGER), 0) AS count
     FROM sale_items WHERE original_product_id = ?1
       AND refunded_quantity < quantity`,
    productId,
  );
  const outstandingReturnable = outstandingRow?.count ?? 0;
  let deletionMovementId: number | null = null;
  if (product.stock_qty > 0) {
    stock.writeMovement(
      tx,
      productId,
      -product.stock_qty,
      'deletion',
      null,
      null,
      actor.user_id,
      reason,
      now,
    );
    const idRow = tx.get<{ id: number }>('SELECT last_insert_rowid() AS id');
    deletionMovementId = idRow ? idRow.id : null;
  }
  products.insertTombstone(tx, product, actor.user_id, now, reason, deletionMovementId);
  products.deleteImage(tx, productId);
  products.deleteProductRow(tx, productId);
  audit.log(
    tx,
    actor.user_id,
    'product_deleted',
    'product',
    String(productId),
    {
      sku: product.sku,
      barcode: product.barcode,
      name: product.name,
      stock_at_deletion: product.stock_qty,
      outstanding_returnable: outstandingReturnable,
      deletion_movement_id: deletionMovementId,
      reason,
    },
    actor.shift_id,
    now,
  );
}

export function deleteProduct(
  actor: Actor,
  db: Db,
  hasher: PasswordHasher,
  currentPassword: string,
  productId: number,
  reasonInput: string,
): void {
  const reason = reasonInput.trim();
  if (reason === '') {
    throw AppError.new('error.reason_required');
  }
  requireCurrentPassword(db, hasher, actor.user_id, currentPassword);
  const now = nowMs();
  db.txn((tx) => {
    requireAdmin(tx, actor);
    const product = products.find(tx, productId);
    if (!product) {
      throw AppError.new('error.product_missing');
    }
    deleteProductInTx(tx, actor, product, reason, now);
  });
}

export function deleteCategory(
  actor: Actor,
  db: Db,
  hasher: PasswordHasher,
  currentPassword: string,
  categoryId: number,
  reasonInput: string,
): number {
  const reason = reasonInput.trim();
  if (reason === '') {
    throw AppError.new('error.reason_required');
  }
  requireCurrentPassword(db, hasher, actor.user_id, currentPassword);
  const now = nowMs();
  return db.txn((tx) => {
    requireAdmin(tx, actor);
    const category = categories.find(tx, categoryId);
    if (!category) {
      throw AppError.new('error.category_missing');
    }
    const productsInCategory = products.list(tx, {
      query: '',
      category_id: categoryId,
      only_active: false,
      low_stock: false,
      limit: 0,
      offset: 0,
    });
    for (const product of productsInCategory) {
      deleteProductInTx(tx, actor, product, reason, now);
    }
    categories.deleteCategory(tx, categoryId);
    audit.log(
      tx,
      actor.user_id,
      'category_deleted',
      'category',
      String(categoryId),
      {
        name: category.name,
        deleted_products: productsInCategory.length,
        reason,
      },
      actor.shift_id,
      now,
    );
    return productsInCategory.length;
  });
}
