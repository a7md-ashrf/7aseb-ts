/**
 * Port of 7aseb-rs/src/services/seed.rs
 *
 * Development-only deterministic demo data. Enabled by `HASEB_DEV_SEED=true`
 * in dev builds when the database has no users.
 */
import { actorNew } from '@shared/domain/user';
import type { Db } from '../data/db';
import * as usersRepo from '../data/users';
import { logWarn } from '../platform/logging';
import { setupFirstUser } from './auth';
import * as catalog from './catalog';
import type { PasswordHasher } from './password';
import * as usersService from './users';

export function seedDev(db: Db, hasher: PasswordHasher): void {
  if (usersRepo.countUsers(db) > 0) {
    return;
  }

  const first = setupFirstUser(db, hasher, 'ahmed', 'أحمد أشرف', 'Admin12345', 'Admin12345', false);
  const actor = actorNew(first.user.id, null);
  usersService.create(actor, db, hasher, 'sara', 'سارة', 'cashier');

  const drinks = catalog.createCategory(actor, db, 'مشروبات');
  const grocery = catalog.createCategory(actor, db, 'بقالة');
  const cleaning = catalog.createCategory(actor, db, 'منظفات');

  const samples: Array<{
    name: string;
    description: string;
    sku: string;
    barcode: string | null;
    categoryId: number;
    priceMinor: number;
    discountPriceMinor: number | null;
    costMinor: number;
    stock: number;
    reorder: number;
  }> = [
    {
      name: 'شاي العروسة',
      description: 'علبة شاي أسود 250 جرام',
      sku: 'P000101',
      barcode: '6221001000011',
      categoryId: drinks.id,
      priceMinor: 3500,
      discountPriceMinor: 2900,
      costMinor: 2200,
      stock: 40,
      reorder: 10,
    },
    {
      name: 'قهوة عربية',
      description: 'قهوة محمصة 200 جرام',
      sku: 'P000102',
      barcode: '6221001000028',
      categoryId: drinks.id,
      priceMinor: 8500,
      discountPriceMinor: null,
      costMinor: 6000,
      stock: 25,
      reorder: 5,
    },
    {
      name: 'مياه معدنية 1.5 لتر',
      description: 'زجاجة مياه',
      sku: 'P000103',
      barcode: '6221001000035',
      categoryId: drinks.id,
      priceMinor: 700,
      discountPriceMinor: null,
      costMinor: 450,
      stock: 120,
      reorder: 24,
    },
    {
      name: 'أرز مصري 1 كجم',
      description: 'أرز أبيض فاخر',
      sku: 'P000104',
      barcode: '6221001000042',
      categoryId: grocery.id,
      priceMinor: 3200,
      discountPriceMinor: null,
      costMinor: 2400,
      stock: 60,
      reorder: 12,
    },
    {
      name: 'زيت عباد الشمس 1 لتر',
      description: 'زيت طبخ',
      sku: 'P000105',
      barcode: '6221001000059',
      categoryId: grocery.id,
      priceMinor: 8900,
      discountPriceMinor: 8200,
      costMinor: 7000,
      stock: 30,
      reorder: 8,
    },
    {
      name: 'سكر أبيض 1 كجم',
      description: 'سكر ناعم',
      sku: 'P000106',
      barcode: '6221001000066',
      categoryId: grocery.id,
      priceMinor: 2800,
      discountPriceMinor: null,
      costMinor: 2100,
      stock: 55,
      reorder: 10,
    },
    {
      name: 'سائل غسيل الأطباق',
      description: 'سائل منظف 750 مل',
      sku: 'P000107',
      barcode: '6221001000073',
      categoryId: cleaning.id,
      priceMinor: 4500,
      discountPriceMinor: null,
      costMinor: 3100,
      stock: 18,
      reorder: 6,
    },
    {
      name: 'مناديل ورقية',
      description: 'علبة مناديل 200 منديل',
      sku: 'P000108',
      barcode: '6221001000080',
      categoryId: grocery.id,
      priceMinor: 2500,
      discountPriceMinor: null,
      costMinor: 1700,
      stock: 4,
      reorder: 10,
    },
  ];

  for (const sample of samples) {
    catalog.createProduct(actor, db, {
      sku: sample.sku,
      barcode: sample.barcode,
      name: sample.name,
      description: sample.description,
      category_id: sample.categoryId,
      price_minor: sample.priceMinor,
      discount_price_minor: sample.discountPriceMinor,
      cost_minor: sample.costMinor,
      initial_stock: sample.stock,
      reorder_level: sample.reorder,
      is_active: true,
    });
  }

  console.error('DEV SEED: ahmed/Admin12345');
  logWarn('development seed data created; do not use in production');
}
