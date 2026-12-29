/**
 * IPC contract between the Electron renderer and main process.
 *
 * Every command name is `group.method` and mirrors a Rust service module
 * function (or a small Electron-backed helper like dialogs).
 */
import type { AppErrorPayload } from './domain/errors';
import type { Actor, CredentialChange, LoginOutcome, Role, SetupResult, User } from './domain';
import type { AuditEvent, AuditFilter, AuthEventFilter, AuthEventRow } from './domain/audit';
import type { BackupInfo } from './domain/backup';
import type {
  DebtCustomer,
  DebtDetail,
  DebtFilter,
  DebtLedgerEntry,
  DebtSummary,
} from './domain/debt';
import type { NewProduct, Product, ProductEdit, ProductFilter, Category } from './domain/product';
import type {
  InventoryReport,
  DashboardStats,
  ReportSummary,
  SalesReportFilter,
} from './domain/reports';
import type {
  Return,
  ReturnDetail,
  ReturnEligibility,
  ReturnFilter,
  ReturnRequest,
} from './domain/returns';
import type {
  Cart,
  CartValidation,
  CheckoutRequest,
  PaymentMethod,
  Sale,
  SaleDetail,
} from './domain/sale';
import type { Settings } from './domain/settings';
import type { Shift, ShiftSummary } from './domain/shift';
import type { LedgerMismatch, MovementType, StockMovement } from './domain/stock';
import type {
  GeneratedStockKey,
  StockAuthorizationKey,
  StockKeyConsumption,
} from './domain/stock_keys';
import type { Diagnostics, StartupInfo } from './domain/system';
import type {
  PurchaseLineInput,
  PurchasePayment,
  PurchaseReceipt,
  TreasuryEntry,
  TreasurySummary,
} from './domain/treasury';

/** The single IPC channel between the renderer and the main process. */
export const IPC_CHANNEL = 'haseb:invoke';

export interface IpcRequest {
  group: string;
  method: string;
  args: unknown;
}

export type IpcResponse = { ok: true; value: unknown } | { ok: false; error: AppErrorPayload };

/** API exposed on `window.haseb` by the preload script. */
export interface HasebBridge {
  invoke(request: IpcRequest): Promise<IpcResponse>;
}

export interface SystemPingResult {
  appVersion: string;
  electron: string | null;
  chrome: string | null;
  node: string;
  platform: string;
  arch: string;
  sqliteVersion: string;
  schemaVersion: string;
}

export interface PathsInfo {
  dataDir: string;
  dbPath: string;
  backupDir: string;
  logDir: string;
  lockPath: string;
}

export interface PickedImage {
  data_url: string;
  bytes_base64: string;
}

// ---------------------------------------------------------------------------
// Command argument helpers
// ---------------------------------------------------------------------------

export interface LogClockAnomalyArgs {
  detail: string;
  now: number;
}

export interface SaveCsvArgs {
  file_name: string;
  contents: string;
}

// ---------------------------------------------------------------------------
// The command map
// ---------------------------------------------------------------------------

export interface HasebCommands {
  // system
  'system.ping': { args: null; result: SystemPingResult };
  'system.getPaths': { args: null; result: PathsInfo };
  'system.startup': { args: null; result: StartupInfo };
  'system.settings': { args: null; result: Settings };
  'system.hasUsers': { args: null; result: boolean };
  'system.diagnostics': { args: null; result: Diagnostics };
  'system.logClockAnomaly': { args: LogClockAnomalyArgs; result: void };
  'system.quit': { args: null; result: void };

  // dialog
  'dialog.pickImage': { args: null; result: PickedImage | null };
  'dialog.pickBackupFile': { args: null; result: string | null };
  'dialog.saveCsv': { args: SaveCsvArgs; result: boolean };

  // auth
  'auth.setupFirstUser': {
    args: {
      username: string;
      display_name: string;
      password: string;
      confirm: string;
      with_recovery: boolean;
    };
    result: SetupResult;
  };
  'auth.login': {
    args: { username: string; password: string; opening_float_minor: number };
    result: LoginOutcome;
  };
  'auth.requireCurrentPassword': {
    args: { user_id: number; password: string };
    result: void;
  };
  'auth.completeForcedChange': {
    args: { user_id: number; new_password: string; confirm: string; username: string };
    result: User;
  };
  'auth.changeCredentials': {
    args: { user_id: number; change: CredentialChange };
    result: User;
  };
  'auth.generateRecoveryCode': {
    args: { user_id: number; current_password: string };
    result: string;
  };
  'auth.resetWithRecovery': {
    args: { username: string; code: string; new_password: string; confirm: string };
    result: void;
  };
  'auth.forceEndActiveShift': {
    args: { username: string; password: string };
    result: Shift;
  };
  'auth.lock': { args: { user_id: number }; result: void };
  'auth.unlock': { args: { user: User; password: string }; result: void };
  'auth.closeCurrentShift': {
    args: {
      user: User;
      shift_id: number;
      counted_cash_minor: number | null;
      note: string | null;
      reason: string;
    };
    result: ShiftSummary;
  };

  // users
  'users.list': { args: { actor: Actor }; result: User[] };
  'users.create': {
    args: { actor: Actor; username: string; display_name: string; role: Role };
    result: [User, string];
  };
  'users.updateUser': {
    args: {
      actor: Actor;
      user_id: number;
      username: string;
      display_name: string;
      role: Role;
    };
    result: User;
  };
  'users.reviewRoles': {
    args: { actor: Actor; assignments: Array<[number, Role]> };
    result: void;
  };
  'users.resetPassword': {
    args: { actor: Actor; user_id: number };
    result: string;
  };
  'users.setActive': {
    args: { actor: Actor; user_id: number; active: boolean };
    result: void;
  };

  // catalog
  'catalog.listCategories': {
    args: { include_inactive: boolean };
    result: Category[];
  };
  'catalog.createCategory': {
    args: { actor: Actor; name: string };
    result: Category;
  };
  'catalog.renameCategory': {
    args: { actor: Actor; id: number; name: string };
    result: void;
  };
  'catalog.setCategoryActive': {
    args: { actor: Actor; id: number; active: boolean };
    result: void;
  };
  'catalog.listProducts': {
    args: { actor: Actor; filter: ProductFilter };
    result: Product[];
  };
  'catalog.findProduct': { args: { id: number }; result: Product };
  'catalog.searchForSale': { args: { query: string }; result: Product[] };
  'catalog.browseForSale': {
    args: { category_id: number | null; limit: number };
    result: Product[];
  };
  'catalog.createProduct': {
    args: { actor: Actor; new_product: NewProduct };
    result: Product;
  };
  'catalog.createProductFunded': {
    args: { actor: Actor; new_product: NewProduct; payments: PurchasePayment[] };
    result: Product;
  };
  'catalog.updateProduct': {
    args: { actor: Actor; id: number; edit: ProductEdit };
    result: Product;
  };
  'catalog.setProductActive': {
    args: { actor: Actor; id: number; active: boolean };
    result: void;
  };
  'catalog.setProductImage': {
    args: { actor: Actor; id: number; bytes_base64: string };
    result: string;
  };
  'catalog.lowStock': {
    args: { actor: Actor; limit: number };
    result: Product[];
  };
  'catalog.nextSku': { args: null; result: string };
  'catalog.rebuildSearchIndex': { args: { actor: Actor }; result: number };
  'catalog.deleteProduct': {
    args: {
      actor: Actor;
      current_password: string;
      product_id: number;
      reason: string;
    };
    result: void;
  };
  'catalog.deleteCategory': {
    args: {
      actor: Actor;
      current_password: string;
      category_id: number;
      reason: string;
    };
    result: number;
  };

  // checkout
  'checkout.revalidate': { args: { cart: Cart }; result: CartValidation };
  'checkout.checkout': {
    args: { actor: Actor; request: CheckoutRequest };
    result: SaleDetail;
  };
  'checkout.changeFor': {
    args: { total_minor: number; received_minor: number };
    result: number;
  };

  // inventory
  'inventory.adjust': {
    args: {
      actor: Actor;
      product_id: number;
      delta: number;
      reason: string;
      movement_type: MovementType;
    };
    result: Product;
  };
  'inventory.setStock': {
    args: {
      actor: Actor;
      product_id: number;
      new_stock: number;
      reason: string;
      stocktake: boolean;
    };
    result: Product;
  };
  'inventory.damage': {
    args: { actor: Actor; product_id: number; qty: number; reason: string };
    result: Product;
  };
  'inventory.historyForProduct': {
    args: { actor: Actor; product_id: number; limit: number };
    result: StockMovement[];
  };
  'inventory.reconciliation': {
    args: { actor: Actor };
    result: LedgerMismatch[];
  };
  'inventory.repairReconciliation': {
    args: { actor: Actor };
    result: number;
  };

  // purchases
  'purchases.detail': {
    args: { actor: Actor; purchase_id: number };
    result: PurchaseReceipt;
  };
  'purchases.restock': {
    args: {
      actor: Actor;
      lines: PurchaseLineInput[];
      payments: PurchasePayment[];
      supplier_reference: string | null;
      note: string | null;
    };
    result: number;
  };

  // returns
  'returns.lookupByReceipt': {
    args: { actor: Actor; receipt_no: string };
    result: SaleDetail;
  };
  'returns.searchSales': { args: { actor: Actor; query: string }; result: Sale[] };
  'returns.findSale': { args: { actor: Actor; sale_id: number }; result: SaleDetail };
  'returns.eligibility': {
    args: { actor: Actor; sale_id: number; receiptless: boolean };
    result: ReturnEligibility;
  };
  'returns.createReturn': {
    args: { actor: Actor; request: ReturnRequest };
    result: ReturnDetail;
  };
  'returns.list': { args: { actor: Actor; filter: ReturnFilter }; result: Return[] };
  'returns.detail': { args: { actor: Actor; return_id: number }; result: ReturnDetail };

  // debts
  'debts.customers': { args: { actor: Actor; query: string }; result: DebtCustomer[] };
  'debts.debtorUsers': { args: { actor: Actor }; result: Array<[number, string]> };
  'debts.createCustomer': {
    args: { actor: Actor; name: string; note: string | null };
    result: DebtCustomer;
  };
  'debts.customersWithBalance': {
    args: { actor: Actor; query: string };
    result: Array<[DebtCustomer, number]>;
  };
  'debts.customerStatement': {
    args: { actor: Actor; customer_id: number };
    result: [DebtCustomer, DebtSummary[], DebtLedgerEntry[]];
  };
  'debts.renameCustomer': {
    args: { actor: Actor; customer_id: number; name: string };
    result: void;
  };
  'debts.mergeCustomers': {
    args: { actor: Actor; source_id: number; target_id: number };
    result: number;
  };
  'debts.list': { args: { actor: Actor; filter: DebtFilter }; result: DebtSummary[] };
  'debts.detail': { args: { actor: Actor; debt_id: number }; result: DebtDetail };
  'debts.pay': {
    args: {
      actor: Actor;
      debt_id: number;
      amount_minor: number;
      method: PaymentMethod;
      cash_received_minor: number | null;
      client_operation_id: string;
    };
    result: DebtDetail;
  };

  // stockAuthorization
  'stockAuthorization.generate': {
    args: {
      actor: Actor;
      current_password: string;
      cashier_id: number;
      expires_at: number;
      max_uses: number;
      batch_count: number;
    };
    result: GeneratedStockKey[];
  };
  'stockAuthorization.consume': {
    args: {
      actor: Actor;
      code: string;
      reason: string;
      lines: PurchaseLineInput[];
      payments: PurchasePayment[];
    };
    result: StockKeyConsumption;
  };
  'stockAuthorization.list': {
    args: { actor: Actor; limit: number };
    result: StockAuthorizationKey[];
  };
  'stockAuthorization.revoke': {
    args: { actor: Actor; key_id: number };
    result: void;
  };

  // shifts
  'shifts.summaries': {
    args: { actor: Actor; user_id: number | null; from: number; to: number; limit: number };
    result: ShiftSummary[];
  };
  'shifts.currentSummary': {
    args: { actor: Actor };
    result: ShiftSummary | null;
  };

  // treasury
  'treasury.summary': { args: { actor: Actor }; result: TreasurySummary };
  'treasury.initialize': {
    args: { actor: Actor; amount_minor: number };
    result: void;
  };
  'treasury.deposit': {
    args: { actor: Actor; amount_minor: number; reason: string };
    result: void;
  };
  'treasury.withdraw': {
    args: { actor: Actor; amount_minor: number; reason: string };
    result: void;
  };
  'treasury.ledger': {
    args: { actor: Actor; limit: number };
    result: TreasuryEntry[];
  };

  // settings
  'settings.load': { args: null; result: Settings };
  'settings.update': { args: { actor: Actor; settings: Settings }; result: Settings };
  'settings.setLanguage': {
    args: { actor: Actor | null; language: string };
    result: void;
  };

  // reports
  'reports.dashboard': { args: { actor: Actor }; result: DashboardStats };
  'reports.salesReport': {
    args: { actor: Actor; filter: SalesReportFilter };
    result: Sale[];
  };
  'reports.saleDetail': { args: { actor: Actor; sale_id: number }; result: SaleDetail };
  'reports.returnsReport': {
    args: { actor: Actor; filter: ReturnFilter };
    result: Return[];
  };
  'reports.shiftSummaries': {
    args: { actor: Actor; user_id: number | null; from: number; to: number; limit: number };
    result: ShiftSummary[];
  };
  'reports.inventoryReport': { args: { actor: Actor }; result: InventoryReport };
  'reports.reportSummary': {
    args: { actor: Actor; from: number; to: number; cashier_id: number | null };
    result: ReportSummary;
  };
  'reports.profit': {
    args: {
      actor: Actor;
      from: number;
      to: number;
      cashier_id: number | null;
    };
    result: number;
  };
  'reports.movements': {
    args: { actor: Actor; limit: number };
    result: StockMovement[];
  };
  'reports.auditEvents': {
    args: { actor: Actor; filter: AuditFilter };
    result: AuditEvent[];
  };
  'reports.authEvents': {
    args: { actor: Actor; filter: AuthEventFilter };
    result: AuthEventRow[];
  };
  'reports.usersForFilter': { args: { actor: Actor }; result: User[] };
  'reports.writeExport': {
    args: { path: string; contents: string };
    result: void;
  };

  // backup
  'backup.backupDir': { args: { settings: Settings }; result: string };
  'backup.createBackup': {
    args: { reason: string; actor_id: number | null; shift_id: number | null };
    result: string;
  };
  'backup.list': { args: null; result: BackupInfo[] };
  'backup.validate': { args: { path: string }; result: void };
  'backup.restore': {
    args: { actor: Actor; backup_path: string; current_password: string };
    result: string;
  };
  'backup.formatSize': { args: { bytes: number }; result: string };
  'backup.flushPendingRestoreAudit': { args: null; result: void };
}

export type CommandName = keyof HasebCommands;
export type CommandArgs<K extends CommandName> = HasebCommands[K]['args'];
export type CommandResult<K extends CommandName> = HasebCommands[K]['result'];

/**
 * Runtime list of every command name. The type-level check below guarantees
 * it cannot drift from `HasebCommands`.
 */
export const COMMAND_NAMES = [
  'system.ping',
  'system.getPaths',
  'system.startup',
  'system.settings',
  'system.hasUsers',
  'system.diagnostics',
  'system.logClockAnomaly',
  'system.quit',
  'dialog.pickImage',
  'dialog.pickBackupFile',
  'dialog.saveCsv',
  'auth.setupFirstUser',
  'auth.login',
  'auth.requireCurrentPassword',
  'auth.completeForcedChange',
  'auth.changeCredentials',
  'auth.generateRecoveryCode',
  'auth.resetWithRecovery',
  'auth.forceEndActiveShift',
  'auth.lock',
  'auth.unlock',
  'auth.closeCurrentShift',
  'users.list',
  'users.create',
  'users.updateUser',
  'users.reviewRoles',
  'users.resetPassword',
  'users.setActive',
  'catalog.listCategories',
  'catalog.createCategory',
  'catalog.renameCategory',
  'catalog.setCategoryActive',
  'catalog.listProducts',
  'catalog.findProduct',
  'catalog.searchForSale',
  'catalog.browseForSale',
  'catalog.createProduct',
  'catalog.createProductFunded',
  'catalog.updateProduct',
  'catalog.setProductActive',
  'catalog.setProductImage',
  'catalog.lowStock',
  'catalog.nextSku',
  'catalog.rebuildSearchIndex',
  'catalog.deleteProduct',
  'catalog.deleteCategory',
  'checkout.revalidate',
  'checkout.checkout',
  'checkout.changeFor',
  'inventory.adjust',
  'inventory.setStock',
  'inventory.damage',
  'inventory.historyForProduct',
  'inventory.reconciliation',
  'inventory.repairReconciliation',
  'purchases.detail',
  'purchases.restock',
  'returns.lookupByReceipt',
  'returns.searchSales',
  'returns.findSale',
  'returns.eligibility',
  'returns.createReturn',
  'returns.list',
  'returns.detail',
  'debts.customers',
  'debts.debtorUsers',
  'debts.createCustomer',
  'debts.customersWithBalance',
  'debts.customerStatement',
  'debts.renameCustomer',
  'debts.mergeCustomers',
  'debts.list',
  'debts.detail',
  'debts.pay',
  'stockAuthorization.generate',
  'stockAuthorization.consume',
  'stockAuthorization.list',
  'stockAuthorization.revoke',
  'shifts.summaries',
  'shifts.currentSummary',
  'treasury.summary',
  'treasury.initialize',
  'treasury.deposit',
  'treasury.withdraw',
  'treasury.ledger',
  'settings.load',
  'settings.update',
  'settings.setLanguage',
  'reports.dashboard',
  'reports.salesReport',
  'reports.saleDetail',
  'reports.returnsReport',
  'reports.shiftSummaries',
  'reports.inventoryReport',
  'reports.reportSummary',
  'reports.profit',
  'reports.movements',
  'reports.auditEvents',
  'reports.authEvents',
  'reports.usersForFilter',
  'reports.writeExport',
  'backup.backupDir',
  'backup.createBackup',
  'backup.list',
  'backup.validate',
  'backup.restore',
  'backup.formatSize',
  'backup.flushPendingRestoreAudit',
] as const satisfies readonly CommandName[];

// Compile-time guarantee that COMMAND_NAMES covers every HasebCommands key.
type MissingFromCommandNames = Exclude<CommandName, (typeof COMMAND_NAMES)[number]>;
export const COMMAND_NAMES_COMPLETE: MissingFromCommandNames extends never ? true : never = true;
