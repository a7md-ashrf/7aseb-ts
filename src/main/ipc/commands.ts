/**
 * Typed command registry behind the single `haseb:invoke` IPC channel.
 *
 * Each command mirrors a Rust service module function; Electron-only actions
 * (dialogs, quit) go through `AppControls` so the registry stays testable
 * without Electron.
 */
import path from 'node:path';
import { AppError, toAppError, type AppErrorPayload } from '@shared/domain/errors';
import type { CommandArgs, CommandName, CommandResult, IpcRequest, PickedImage } from '@shared/ipc';
import { APP_VERSION } from '@shared/version';
import * as audit from '../data/audit';
import { dataUrl, processImage, readImageFile } from '../platform/images';
import type { Services } from '../services';
import * as auth from '../services/auth';
import * as backupService from '../services/backup';
import * as catalog from '../services/catalog';
import * as checkout from '../services/checkout';
import * as debts from '../services/debts';
import * as inventory from '../services/inventory';
import * as purchases from '../services/purchases';
import * as reports from '../services/reports';
import * as returns from '../services/returns';
import * as settingsService from '../services/settings';
import * as shifts from '../services/shifts';
import * as stockAuthorization from '../services/stock_authorization';
import * as treasury from '../services/treasury';
import * as users from '../services/users';

/** Electron-backed actions needed by commands. Faked in unit tests. */
export interface AppControls {
  quit(): void;
  pickImageFile(): Promise<string | null>;
  pickBackupFile(): Promise<string | null>;
  saveCsvFile(defaultName: string): Promise<string | null>;
}

export function defaultAppControls(): AppControls {
  return {
    quit: () => process.exit(0),
    pickImageFile: async () => null,
    pickBackupFile: async () => null,
    saveCsvFile: async () => null,
  };
}

type AnyHandler = (services: Services, args: unknown) => unknown;

export class CommandRegistry {
  private readonly handlers = new Map<string, AnyHandler>();

  add<K extends CommandName>(
    name: K,
    handler: (
      services: Services,
      args: CommandArgs<K>,
    ) => CommandResult<K> | Promise<CommandResult<K>>,
  ): this {
    this.handlers.set(name, handler as unknown as AnyHandler);
    return this;
  }

  get(name: string): AnyHandler | undefined {
    return this.handlers.get(name);
  }

  names(): string[] {
    return [...this.handlers.keys()].sort();
  }
}

/** Register a command whose arguments must be a non-null object. */
function commandWithArgs<K extends CommandName>(
  registry: CommandRegistry,
  name: K,
  handler: (
    services: Services,
    args: CommandArgs<K>,
  ) => CommandResult<K> | Promise<CommandResult<K>>,
): void {
  registry.add(name, (services, args) => {
    const raw: unknown = args;
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
      throw AppError.withDetail('unexpected_error', 'invalid command arguments');
    }
    return handler(services, args);
  });
}

export type DispatchResult = { ok: true; value: unknown } | { ok: false; error: AppErrorPayload };

export function buildRegistry(controls: AppControls = defaultAppControls()): CommandRegistry {
  const registry = new CommandRegistry();

  // -------------------------------------------------------------------------
  // system
  // -------------------------------------------------------------------------
  registry.add('system.ping', (services) => ({
    appVersion: APP_VERSION,
    electron: process.versions.electron ?? null,
    chrome: process.versions.chrome ?? null,
    node: process.versions.node,
    platform: process.platform,
    arch: process.arch,
    sqliteVersion: services.sqliteVersion,
    schemaVersion: services.db.schemaVersion(),
  }));
  registry.add('system.getPaths', (services) => ({ ...services.paths }));
  registry.add('system.startup', (services) => ({
    ...services.startup,
    settings: { ...services.startup.settings },
  }));
  registry.add('system.settings', (services) => services.settings());
  registry.add('system.hasUsers', (services) => services.hasUsers());
  registry.add('system.diagnostics', (services) => services.diagnostics());
  commandWithArgs(registry, 'system.logClockAnomaly', (services, args) => {
    audit.log(
      services.db,
      null,
      'clock_anomaly',
      'system',
      null,
      { detail: args.detail },
      null,
      args.now,
    );
  });
  registry.add('system.quit', () => {
    controls.quit();
  });

  // -------------------------------------------------------------------------
  // dialog
  // -------------------------------------------------------------------------
  registry.add('dialog.pickImage', async (): Promise<PickedImage | null> => {
    const filePath = await controls.pickImageFile();
    if (filePath === null) {
      return null;
    }
    const bytes = readImageFile(filePath);
    const processed = await processImage(bytes);
    return {
      data_url: dataUrl(processed.mime_type, processed.bytes),
      bytes_base64: processed.bytes.toString('base64'),
    };
  });
  registry.add('dialog.pickBackupFile', () => controls.pickBackupFile());
  commandWithArgs(registry, 'dialog.saveCsv', async (_services, args) => {
    const chosen = await controls.saveCsvFile(args.file_name);
    if (chosen === null) {
      return false;
    }
    const filePath = path.extname(chosen) === '' ? `${chosen}.csv` : chosen;
    reports.writeExport(filePath, args.contents);
    return true;
  });

  // -------------------------------------------------------------------------
  // auth
  // -------------------------------------------------------------------------
  commandWithArgs(registry, 'auth.setupFirstUser', (services, args) =>
    auth.setupFirstUser(
      services.db,
      services.hasher,
      args.username,
      args.display_name,
      args.password,
      args.confirm,
      args.with_recovery,
    ),
  );
  commandWithArgs(registry, 'auth.login', (services, args) =>
    auth.login(
      services.db,
      services.hasher,
      args.username,
      args.password,
      args.opening_float_minor,
    ),
  );
  commandWithArgs(registry, 'auth.requireCurrentPassword', (services, args) => {
    auth.requireCurrentPassword(services.db, services.hasher, args.user_id, args.password);
  });
  commandWithArgs(registry, 'auth.completeForcedChange', (services, args) =>
    auth.completeForcedChange(
      services.db,
      services.hasher,
      args.user_id,
      args.new_password,
      args.confirm,
      args.username,
    ),
  );
  commandWithArgs(registry, 'auth.changeCredentials', (services, args) =>
    auth.changeCredentials(services.db, services.hasher, args.user_id, args.change),
  );
  commandWithArgs(registry, 'auth.generateRecoveryCode', (services, args) =>
    auth.generateRecoveryCode(services.db, services.hasher, args.user_id, args.current_password),
  );
  commandWithArgs(registry, 'auth.resetWithRecovery', (services, args) => {
    auth.resetWithRecovery(
      services.db,
      services.hasher,
      args.username,
      args.code,
      args.new_password,
      args.confirm,
    );
  });
  commandWithArgs(registry, 'auth.forceEndActiveShift', (services, args) =>
    auth.forceEndActiveShift(services.db, services.hasher, args.username, args.password),
  );
  commandWithArgs(registry, 'auth.lock', (services, args) => {
    auth.lock(services.db, args.user_id);
  });
  commandWithArgs(registry, 'auth.unlock', (services, args) => {
    auth.unlock(services.db, services.hasher, args.user, args.password);
  });
  commandWithArgs(registry, 'auth.closeCurrentShift', (services, args) =>
    auth.closeCurrentShift(
      services.db,
      args.user,
      args.shift_id,
      args.counted_cash_minor,
      args.note,
      args.reason,
    ),
  );

  // -------------------------------------------------------------------------
  // users
  // -------------------------------------------------------------------------
  commandWithArgs(registry, 'users.list', (services, args) => users.list(args.actor, services.db));
  commandWithArgs(registry, 'users.create', (services, args) =>
    users.create(
      args.actor,
      services.db,
      services.hasher,
      args.username,
      args.display_name,
      args.role,
    ),
  );
  commandWithArgs(registry, 'users.updateUser', (services, args) =>
    users.updateUser(
      args.actor,
      services.db,
      args.user_id,
      args.username,
      args.display_name,
      args.role,
    ),
  );
  commandWithArgs(registry, 'users.reviewRoles', (services, args) => {
    users.reviewRoles(args.actor, services.db, args.assignments);
  });
  commandWithArgs(registry, 'users.resetPassword', (services, args) =>
    users.resetPassword(args.actor, services.db, services.hasher, args.user_id),
  );
  commandWithArgs(registry, 'users.setActive', (services, args) => {
    users.setActive(args.actor, services.db, args.user_id, args.active);
  });

  // -------------------------------------------------------------------------
  // catalog
  // -------------------------------------------------------------------------
  commandWithArgs(registry, 'catalog.listCategories', (services, args) =>
    catalog.listCategories(services.db, args.include_inactive),
  );
  commandWithArgs(registry, 'catalog.createCategory', (services, args) =>
    catalog.createCategory(args.actor, services.db, args.name),
  );
  commandWithArgs(registry, 'catalog.renameCategory', (services, args) => {
    catalog.renameCategory(args.actor, services.db, args.id, args.name);
  });
  commandWithArgs(registry, 'catalog.setCategoryActive', (services, args) => {
    catalog.setCategoryActive(args.actor, services.db, args.id, args.active);
  });
  commandWithArgs(registry, 'catalog.listProducts', (services, args) =>
    catalog.listProducts(args.actor, services.db, args.filter),
  );
  commandWithArgs(registry, 'catalog.findProduct', (services, args) =>
    catalog.findProduct(services.db, args.id),
  );
  commandWithArgs(registry, 'catalog.searchForSale', (services, args) =>
    catalog.searchForSale(services.db, args.query),
  );
  commandWithArgs(registry, 'catalog.browseForSale', (services, args) =>
    catalog.browseForSale(services.db, args.category_id, args.limit),
  );
  commandWithArgs(registry, 'catalog.createProduct', (services, args) =>
    catalog.createProduct(args.actor, services.db, args.new_product),
  );
  commandWithArgs(registry, 'catalog.createProductFunded', (services, args) =>
    catalog.createProductFunded(args.actor, services.db, args.new_product, args.payments),
  );
  commandWithArgs(registry, 'catalog.updateProduct', (services, args) =>
    catalog.updateProduct(args.actor, services.db, args.id, args.edit),
  );
  commandWithArgs(registry, 'catalog.setProductActive', (services, args) => {
    catalog.setProductActive(args.actor, services.db, args.id, args.active);
  });
  commandWithArgs(registry, 'catalog.setProductImage', (services, args) =>
    catalog.setProductImage(
      args.actor,
      services.db,
      args.id,
      Buffer.from(args.bytes_base64, 'base64'),
    ),
  );
  commandWithArgs(registry, 'catalog.lowStock', (services, args) =>
    catalog.lowStock(args.actor, services.db, args.limit),
  );
  registry.add('catalog.nextSku', (services) => catalog.nextSku(services.db));
  commandWithArgs(registry, 'catalog.rebuildSearchIndex', (services, args) =>
    catalog.rebuildSearchIndex(args.actor, services.db),
  );
  commandWithArgs(registry, 'catalog.deleteProduct', (services, args) => {
    catalog.deleteProduct(
      args.actor,
      services.db,
      services.hasher,
      args.current_password,
      args.product_id,
      args.reason,
    );
  });
  commandWithArgs(registry, 'catalog.deleteCategory', (services, args) =>
    catalog.deleteCategory(
      args.actor,
      services.db,
      services.hasher,
      args.current_password,
      args.category_id,
      args.reason,
    ),
  );

  // -------------------------------------------------------------------------
  // checkout
  // -------------------------------------------------------------------------
  commandWithArgs(registry, 'checkout.revalidate', (services, args) =>
    checkout.revalidate(services.db, args.cart),
  );
  commandWithArgs(registry, 'checkout.checkout', (services, args) =>
    checkout.checkout(args.actor, services.db, args.request),
  );
  commandWithArgs(registry, 'checkout.changeFor', (_services, args) =>
    checkout.changeFor(args.total_minor, args.received_minor),
  );

  // -------------------------------------------------------------------------
  // inventory
  // -------------------------------------------------------------------------
  commandWithArgs(registry, 'inventory.adjust', (services, args) =>
    inventory.adjust(
      args.actor,
      services.db,
      args.product_id,
      args.delta,
      args.reason,
      args.movement_type,
    ),
  );
  commandWithArgs(registry, 'inventory.setStock', (services, args) =>
    inventory.setStock(
      args.actor,
      services.db,
      args.product_id,
      args.new_stock,
      args.reason,
      args.stocktake,
    ),
  );
  commandWithArgs(registry, 'inventory.damage', (services, args) =>
    inventory.damage(args.actor, services.db, args.product_id, args.qty, args.reason),
  );
  commandWithArgs(registry, 'inventory.historyForProduct', (services, args) =>
    inventory.historyForProduct(args.actor, services.db, args.product_id, args.limit),
  );
  commandWithArgs(registry, 'inventory.reconciliation', (services, args) =>
    inventory.reconciliation(args.actor, services.db),
  );
  commandWithArgs(registry, 'inventory.repairReconciliation', (services, args) =>
    inventory.repairReconciliation(args.actor, services.db),
  );

  // -------------------------------------------------------------------------
  // purchases
  // -------------------------------------------------------------------------
  commandWithArgs(registry, 'purchases.detail', (services, args) =>
    purchases.detail(args.actor, services.db, args.purchase_id),
  );
  commandWithArgs(registry, 'purchases.restock', (services, args) =>
    purchases.restock(
      args.actor,
      services.db,
      args.lines,
      args.payments,
      args.supplier_reference,
      args.note,
    ),
  );

  // -------------------------------------------------------------------------
  // returns
  // -------------------------------------------------------------------------
  commandWithArgs(registry, 'returns.lookupByReceipt', (services, args) =>
    returns.lookupByReceipt(args.actor, services.db, args.receipt_no),
  );
  commandWithArgs(registry, 'returns.searchSales', (services, args) =>
    returns.searchSales(args.actor, services.db, args.query),
  );
  commandWithArgs(registry, 'returns.findSale', (services, args) =>
    returns.findSale(args.actor, services.db, args.sale_id),
  );
  commandWithArgs(registry, 'returns.eligibility', (services, args) =>
    returns.eligibility(args.actor, services.db, args.sale_id, args.receiptless),
  );
  commandWithArgs(registry, 'returns.createReturn', (services, args) =>
    returns.createReturn(args.actor, services.db, args.request),
  );
  commandWithArgs(registry, 'returns.list', (services, args) =>
    returns.list(args.actor, services.db, args.filter),
  );
  commandWithArgs(registry, 'returns.detail', (services, args) =>
    returns.detail(args.actor, services.db, args.return_id),
  );

  // -------------------------------------------------------------------------
  // debts
  // -------------------------------------------------------------------------
  commandWithArgs(registry, 'debts.customers', (services, args) =>
    debts.customers(args.actor, services.db, args.query),
  );
  commandWithArgs(registry, 'debts.debtorUsers', (services, args) =>
    debts.debtorUsers(args.actor, services.db),
  );
  commandWithArgs(registry, 'debts.createCustomer', (services, args) =>
    debts.createCustomer(args.actor, services.db, args.name, args.note),
  );
  commandWithArgs(registry, 'debts.customersWithBalance', (services, args) =>
    debts.customersWithBalance(args.actor, services.db, args.query),
  );
  commandWithArgs(registry, 'debts.customerStatement', (services, args) =>
    debts.customerStatement(args.actor, services.db, args.customer_id),
  );
  commandWithArgs(registry, 'debts.renameCustomer', (services, args) => {
    debts.renameCustomer(args.actor, services.db, args.customer_id, args.name);
  });
  commandWithArgs(registry, 'debts.mergeCustomers', (services, args) =>
    debts.mergeCustomers(args.actor, services.db, args.source_id, args.target_id),
  );
  commandWithArgs(registry, 'debts.list', (services, args) =>
    debts.list(args.actor, services.db, args.filter),
  );
  commandWithArgs(registry, 'debts.detail', (services, args) =>
    debts.detail(args.actor, services.db, args.debt_id),
  );
  commandWithArgs(registry, 'debts.pay', (services, args) =>
    debts.pay(
      args.actor,
      services.db,
      args.debt_id,
      args.amount_minor,
      args.method,
      args.cash_received_minor,
      args.client_operation_id,
    ),
  );

  // -------------------------------------------------------------------------
  // stockAuthorization
  // -------------------------------------------------------------------------
  commandWithArgs(registry, 'stockAuthorization.generate', (services, args) =>
    stockAuthorization.generate(
      args.actor,
      services.db,
      services.hasher,
      args.current_password,
      args.cashier_id,
      args.expires_at,
      args.max_uses,
      args.batch_count,
    ),
  );
  commandWithArgs(registry, 'stockAuthorization.consume', (services, args) =>
    stockAuthorization.consume(
      args.actor,
      services.db,
      services.hasher,
      args.code,
      args.reason,
      args.lines,
      args.payments,
    ),
  );
  commandWithArgs(registry, 'stockAuthorization.list', (services, args) =>
    stockAuthorization.list(args.actor, services.db, args.limit),
  );
  commandWithArgs(registry, 'stockAuthorization.revoke', (services, args) => {
    stockAuthorization.revoke(args.actor, services.db, args.key_id);
  });

  // -------------------------------------------------------------------------
  // shifts
  // -------------------------------------------------------------------------
  commandWithArgs(registry, 'shifts.summaries', (services, args) =>
    shifts.summaries(services.db, args.actor, args.user_id, args.from, args.to, args.limit),
  );
  commandWithArgs(registry, 'shifts.currentSummary', (services, args) =>
    shifts.currentSummary(services.db, args.actor),
  );

  // -------------------------------------------------------------------------
  // treasury
  // -------------------------------------------------------------------------
  commandWithArgs(registry, 'treasury.summary', (services, args) =>
    treasury.summary(args.actor, services.db),
  );
  commandWithArgs(registry, 'treasury.initialize', (services, args) => {
    treasury.initialize(args.actor, services.db, args.amount_minor);
  });
  commandWithArgs(registry, 'treasury.deposit', (services, args) => {
    treasury.deposit(args.actor, services.db, args.amount_minor, args.reason);
  });
  commandWithArgs(registry, 'treasury.withdraw', (services, args) => {
    treasury.withdraw(args.actor, services.db, args.amount_minor, args.reason);
  });
  commandWithArgs(registry, 'treasury.ledger', (services, args) =>
    treasury.ledger(args.actor, services.db, args.limit),
  );

  // -------------------------------------------------------------------------
  // settings
  // -------------------------------------------------------------------------
  registry.add('settings.load', (services) => settingsService.load(services.db));
  commandWithArgs(registry, 'settings.update', (services, args) =>
    settingsService.update(args.actor, services.db, args.settings),
  );
  commandWithArgs(registry, 'settings.setLanguage', (services, args) => {
    settingsService.setLanguage(services.db, args.actor, args.language);
  });

  // -------------------------------------------------------------------------
  // reports
  // -------------------------------------------------------------------------
  commandWithArgs(registry, 'reports.dashboard', (services, args) =>
    reports.dashboard(args.actor, services.db),
  );
  commandWithArgs(registry, 'reports.salesReport', (services, args) =>
    reports.salesReport(args.actor, services.db, args.filter),
  );
  commandWithArgs(registry, 'reports.saleDetail', (services, args) =>
    reports.saleDetail(args.actor, services.db, args.sale_id),
  );
  commandWithArgs(registry, 'reports.returnsReport', (services, args) =>
    reports.returnsReport(args.actor, services.db, args.filter),
  );
  commandWithArgs(registry, 'reports.shiftSummaries', (services, args) =>
    reports.shiftSummaries(args.actor, services.db, args.user_id, args.from, args.to, args.limit),
  );
  commandWithArgs(registry, 'reports.inventoryReport', (services, args) =>
    reports.inventoryReport(args.actor, services.db),
  );
  commandWithArgs(registry, 'reports.reportSummary', (services, args) =>
    reports.reportSummary(args.actor, services.db, args.from, args.to, args.cashier_id),
  );
  commandWithArgs(registry, 'reports.profit', (services, args) =>
    reports.profit(args.actor, services.db, args.from, args.to, args.cashier_id),
  );
  commandWithArgs(registry, 'reports.movements', (services, args) =>
    reports.movements(args.actor, services.db, args.limit),
  );
  commandWithArgs(registry, 'reports.auditEvents', (services, args) =>
    reports.auditEvents(args.actor, services.db, args.filter),
  );
  commandWithArgs(registry, 'reports.authEvents', (services, args) =>
    reports.authEvents(args.actor, services.db, args.filter),
  );
  commandWithArgs(registry, 'reports.usersForFilter', (services, args) =>
    reports.usersForFilter(args.actor, services.db),
  );
  commandWithArgs(registry, 'reports.writeExport', (_services, args) => {
    reports.writeExport(args.path, args.contents);
  });

  // -------------------------------------------------------------------------
  // backup
  // -------------------------------------------------------------------------
  commandWithArgs(registry, 'backup.backupDir', (services, args) =>
    backupService.backupDir(args.settings, services.paths),
  );
  commandWithArgs(registry, 'backup.createBackup', (services, args) =>
    backupService.createBackup(
      services.db,
      services.settings(),
      services.paths,
      args.reason,
      args.actor_id,
      args.shift_id,
    ),
  );
  registry.add('backup.list', (services) =>
    backupService.list(services.settings(), services.paths),
  );
  commandWithArgs(registry, 'backup.validate', (_services, args) => {
    backupService.validate(args.path);
  });
  commandWithArgs(registry, 'backup.restore', (services, args) =>
    backupService.restore(
      args.actor,
      services.db,
      services.hasher,
      services.settings(),
      services.paths,
      args.backup_path,
      args.current_password,
    ),
  );
  commandWithArgs(registry, 'backup.formatSize', (_services, args) =>
    backupService.formatSize(args.bytes),
  );
  registry.add('backup.flushPendingRestoreAudit', (services) => {
    backupService.flushPendingRestoreAudit(services.db, services.paths);
  });

  return registry;
}

export function createDispatch(
  services: Services,
  registry: CommandRegistry = buildRegistry(),
): (request: IpcRequest) => Promise<DispatchResult> {
  return async (request: IpcRequest): Promise<DispatchResult> => {
    try {
      if (!request || typeof request.group !== 'string' || typeof request.method !== 'string') {
        throw AppError.withDetail('unexpected_error', 'malformed ipc request');
      }
      const name = `${request.group}.${request.method}`;
      const handler = registry.get(name);
      if (!handler) {
        throw AppError.withDetail('unexpected_error', `unknown command ${name}`);
      }
      const value = await handler(services, request.args);
      return { ok: true, value };
    } catch (error) {
      return { ok: false, error: toAppError(error).toPayload() };
    }
  };
}
