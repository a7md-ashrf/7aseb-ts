/**
 * Port of 7aseb-rs/src/components/receipt.rs
 */
import { formatMinor } from '@shared/domain/money';
import type { ReturnDetail } from '@shared/domain/returns';
import {
  saleGrossSubtotalMinor,
  paymentMethodLabelKey,
  type SaleDetail,
} from '@shared/domain/sale';
import { returnPolicyFor, type Settings } from '@shared/domain/settings';
import type { PurchaseReceipt } from '@shared/domain/treasury';
import { formatDatetime } from '@shared/clock';
import { languageDirection, t } from '@shared/i18n';
import { useAppState } from '../app/state';
import { printReceipt } from '../print';
import { GITHUB_PROFILE_LABEL, GITHUB_PROFILE_URL, Modal, MoneyText } from './ui';

export type ReceiptData =
  { kind: 'sale'; detail: SaleDetail } | { kind: 'refund'; detail: ReturnDetail };

export function ReceiptView({ data, printArea }: { data: ReceiptData; printArea?: boolean }) {
  const state = useAppState();
  const settings = state.settings;
  const lang = state.lang();
  const dir = languageDirection(lang);
  const tr = (key: string) => t(lang, key);
  const className = printArea ? 'receipt receipt-print-area' : 'receipt';
  const policyWindowDays =
    data.kind === 'sale' ? data.detail.sale.return_window_days : settings.return_window_days;
  return (
    <div
      className={className}
      dir={dir}
      lang={lang}
      style={{ width: `${settings.receipt_width_mm}mm` }}
      data-testid="receipt-view"
    >
      <div className="receipt-store">
        {settings.store_name.trim() !== '' ? <h2>{settings.store_name}</h2> : null}
        {settings.store_address.trim() !== '' ? <p>{settings.store_address}</p> : null}
        <div className="receipt-store-meta">
          {settings.store_phone.trim() !== '' ? <span>{settings.store_phone}</span> : null}
          {settings.tax_number.trim() !== '' ? (
            <span>
              {tr('tax_number')}: {settings.tax_number}
            </span>
          ) : null}
        </div>
        {settings.receipt_header.trim() !== '' ? (
          <p className="receipt-header-text">{settings.receipt_header}</p>
        ) : null}
      </div>
      {data.kind === 'sale' ? (
        <SaleReceipt detail={data.detail} settings={settings} />
      ) : (
        <RefundReceipt detail={data.detail} settings={settings} />
      )}
      <div className="receipt-policy">
        <p>{returnPolicyFor(settings, policyWindowDays, lang)}</p>
      </div>
      {settings.receipt_footer.trim() !== '' ? (
        <p className="receipt-footer">{settings.receipt_footer}</p>
      ) : null}
      <p className="receipt-thanks">{tr('thank_you')}</p>
    </div>
  );
}

export function ReceiptWatermark() {
  return (
    <div className="receipt-watermark">
      <a href={GITHUB_PROFILE_URL} target="_blank" rel="noopener noreferrer" dir="ltr">
        {GITHUB_PROFILE_LABEL}
      </a>
    </div>
  );
}

function SaleReceipt({ detail, settings }: { detail: SaleDetail; settings: Settings }) {
  const state = useAppState();
  const lang = state.lang();
  const tr = (key: string) => t(lang, key);
  const sale = detail.sale;
  return (
    <>
      <div className="receipt-meta">
        <div>
          <span>{tr('receipt_no')}</span>
          <strong dir="ltr">{sale.receipt_no}</strong>
        </div>
        <div>
          <span>{tr('date_time')}</span>
          <strong dir="ltr">{formatDatetime(sale.created_at)}</strong>
        </div>
        <div>
          <span>{tr('user')}</span>
          <strong>{sale.cashier_name}</strong>
        </div>
      </div>
      <table className="receipt-table">
        <thead>
          <tr>
            <th>{tr('items')}</th>
            <th>{tr('quantity')}</th>
            <th>{tr('price')}</th>
            <th>{tr('total')}</th>
          </tr>
        </thead>
        <tbody>
          {detail.items.map((item) => (
            <tr key={item.id}>
              <td>{item.name_snapshot}</td>
              <td dir="ltr">{item.quantity}</td>
              <td dir="ltr">{formatMinor(item.unit_price_minor)}</td>
              <td dir="ltr">{formatMinor(item.final_amount_minor)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="receipt-totals">
        <div>
          <span>{tr('subtotal')}</span>
          <MoneyText minor={saleGrossSubtotalMinor(sale)} symbol={settings.currency_symbol} />
        </div>
        {sale.discount_total_minor > 0 ? (
          <div>
            <span>{tr('discount')}</span>
            <MoneyText minor={-sale.discount_total_minor} symbol={settings.currency_symbol} />
          </div>
        ) : null}
        {sale.offer_discount_minor > 0 ? (
          <div>
            <span>{tr('offer_discount')}</span>
            <MoneyText minor={-sale.offer_discount_minor} symbol={settings.currency_symbol} />
          </div>
        ) : null}
        {sale.tax_total_minor > 0 ? (
          <div>
            <span>
              {tr('tax')}
              {sale.tax_inclusive ? ` (${tr('tax_included')})` : ''}
            </span>
            <MoneyText minor={sale.tax_total_minor} symbol={settings.currency_symbol} />
          </div>
        ) : null}
        <div className="receipt-grand">
          <span>{tr('total')}</span>
          <MoneyText minor={sale.total_minor} symbol={settings.currency_symbol} />
        </div>
      </div>
      <div className="receipt-payment">
        <div>
          <span>{tr('payment_method')}</span>
          <strong>{tr(paymentMethodLabelKey(sale.payment_method))}</strong>
        </div>
        {sale.cash_received_minor !== null ? (
          <div>
            <span>{tr('cash_received')}</span>
            <strong dir="ltr">{formatMinor(sale.cash_received_minor)}</strong>
          </div>
        ) : null}
        {sale.change_minor !== null ? (
          <div>
            <span>{tr('change')}</span>
            <strong dir="ltr">{formatMinor(sale.change_minor)}</strong>
          </div>
        ) : null}
        {detail.debt !== null ? (
          <>
            <div>
              <span>{tr('customer')}</span>
              <strong>{detail.debt.customer_name}</strong>
            </div>
            <div>
              <span>{tr('deposit')}</span>
              <strong dir="ltr">{formatMinor(detail.debt.initial_payment_minor)}</strong>
            </div>
            <div>
              <span>{tr('initial_outstanding')}</span>
              <strong dir="ltr">{formatMinor(detail.debt.initial_outstanding_minor)}</strong>
            </div>
          </>
        ) : null}
      </div>
      <ReceiptWatermark />
    </>
  );
}

function dispositionLabel(lang: 'ar' | 'en', disposition: string): string {
  if (disposition === 'damaged') {
    return t(lang, 'return_damaged');
  }
  if (disposition === 'write_off') {
    return t(lang, 'return_write_off');
  }
  return t(lang, 'return_sellable');
}

function settlementLabel(lang: 'ar' | 'en', kind: string): string {
  if (kind === 'debt_reduction') {
    return t(lang, 'debt_reduction');
  }
  if (kind === 'card') {
    return t(lang, 'card');
  }
  return t(lang, 'cash');
}

function RefundReceipt({ detail, settings }: { detail: ReturnDetail; settings: Settings }) {
  const state = useAppState();
  const lang = state.lang();
  const tr = (key: string) => t(lang, key);
  const ret = detail.ret;
  return (
    <>
      <div className="receipt-kind">{tr('refund_receipt')}</div>
      <div className="receipt-meta">
        <div>
          <span>{tr('receipt_no')}</span>
          <strong dir="ltr">{ret.return_no}</strong>
        </div>
        <div>
          <span>{tr('original_receipt')}</span>
          <strong dir="ltr">{ret.sale_receipt_no}</strong>
        </div>
        <div>
          <span>{tr('date_time')}</span>
          <strong dir="ltr">{formatDatetime(ret.created_at)}</strong>
        </div>
        <div>
          <span>{tr('user')}</span>
          <strong>{ret.processed_by_name}</strong>
        </div>
      </div>
      <table className="receipt-table">
        <thead>
          <tr>
            <th>{tr('items')}</th>
            <th>{tr('quantity')}</th>
            <th>{tr('refund_amount')}</th>
            <th>{tr('disposition')}</th>
          </tr>
        </thead>
        <tbody>
          {detail.items.map((item) => (
            <tr key={item.id}>
              <td>{item.product_name}</td>
              <td dir="ltr">{item.quantity}</td>
              <td dir="ltr">{formatMinor(item.refund_amount_minor)}</td>
              <td>{dispositionLabel(lang, item.disposition)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="receipt-totals">
        <div className="receipt-grand">
          <span>{tr('refund_total')}</span>
          <MoneyText minor={ret.total_minor} symbol={settings.currency_symbol} />
        </div>
        {detail.settlements.map((settlement) => (
          <div key={settlement.id}>
            <span>{settlementLabel(lang, settlement.kind)}</span>
            <strong dir="ltr">{formatMinor(settlement.amount_minor)}</strong>
          </div>
        ))}
      </div>
      <div className="receipt-payment">
        <div>
          <span>{tr('payment_method')}</span>
          <strong>{tr(paymentMethodLabelKey(ret.payment_method))}</strong>
        </div>
        <div>
          <span>{tr('return_reason')}</span>
          <strong>{ret.reason}</strong>
        </div>
        {ret.note !== null ? (
          <div>
            <span>{tr('note')}</span>
            <strong>{ret.note}</strong>
          </div>
        ) : null}
      </div>
      <ReceiptWatermark />
    </>
  );
}

export function PurchaseReceiptModal({
  data,
  onClose,
}: {
  data: PurchaseReceipt;
  onClose: () => void;
}) {
  const state = useAppState();
  const lang = state.lang();
  const tr = (key: string) => t(lang, key);
  const settings = state.settings;
  return (
    <Modal
      title={tr('restock_receipt')}
      wide
      onClose={onClose}
      footer={
        <>
          <button className="btn btn-secondary" type="button" onClick={() => onClose()}>
            {tr('close')}
          </button>
          <button className="btn btn-primary" type="button" onClick={() => printReceipt()}>
            {tr('print_receipt')}
          </button>
        </>
      }
    >
      <div className="receipt-print-area" style={{ width: `${settings.receipt_width_mm}mm` }}>
        <div className="receipt-store">
          <h2>{settings.store_name}</h2>
          <p>{tr('restock_receipt')}</p>
        </div>
        <div className="receipt-meta">
          <div>
            <span>{tr('receipt_no')}</span>
            <strong dir="ltr">#{data.id}</strong>
          </div>
          <div>
            <span>{tr('date_time')}</span>
            <strong dir="ltr">{formatDatetime(data.created_at)}</strong>
          </div>
          {data.supplier_reference ? (
            <div>
              <span>{tr('supplier')}</span>
              <strong>{data.supplier_reference}</strong>
            </div>
          ) : null}
        </div>
        <table className="receipt-table">
          <thead>
            <tr>
              <th>{tr('product_name')}</th>
              <th>{tr('quantity')}</th>
              <th>{tr('unit_cost')}</th>
              <th>{tr('total')}</th>
            </tr>
          </thead>
          <tbody>
            {data.lines.map((line, index) => (
              <tr key={index}>
                <td>
                  {line.product_name}
                  <div className="muted small" dir="ltr">
                    {line.product_sku}
                  </div>
                </td>
                <td dir="ltr">{line.quantity}</td>
                <td dir="ltr">{formatMinor(line.unit_cost_minor)}</td>
                <td dir="ltr">{formatMinor(line.total_cost_minor)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="receipt-totals">
          <div className="receipt-grand">
            <span>{tr('total')}</span>
            <MoneyText minor={data.total_cost_minor} symbol={settings.currency_symbol} />
          </div>
        </div>
        <div className="receipt-payment">
          {data.payments.map((payment, index) => (
            <div key={index}>
              <span>
                {payment.source_kind === 'pos_cash' ? tr('pos_source') : tr('external_source')}
              </span>
              <strong dir="ltr">{formatMinor(payment.amount_minor)}</strong>
            </div>
          ))}
          {data.note ? (
            <div>
              <span>{tr('note')}</span>
              <strong>{data.note}</strong>
            </div>
          ) : null}
        </div>
        <ReceiptWatermark />
      </div>
    </Modal>
  );
}

export function ReceiptModal({ data, onClose }: { data: ReceiptData; onClose: () => void }) {
  const state = useAppState();
  const lang = state.lang();
  const tr = (key: string) => t(lang, key);
  return (
    <Modal
      title={tr('receipt_preview')}
      wide
      onClose={onClose}
      footer={
        <>
          <button className="btn btn-secondary" type="button" onClick={() => onClose()}>
            {tr('close')}
          </button>
          <button className="btn btn-primary" type="button" onClick={() => printReceipt()}>
            {tr('print_receipt')}
          </button>
        </>
      }
    >
      <ReceiptView data={data} printArea />
    </Modal>
  );
}
