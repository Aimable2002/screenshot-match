import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { ArrowDownToLine, ChevronRight, Search } from "lucide-react";
import { currency, type Payment } from "./model";
export function Status({ children }: { children: string }) {
  return (
    <span
      className={`fin-status ${["Failed", "Rejected", "Suspended", "Error"].includes(children) ? "negative" : ["Pending", "Needs review", "Awaiting approval"].includes(children) ? "pending" : ""}`}
    >
      {children}
    </span>
  );
}
export function Stat({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="fin-stat">
      <span>{label}</span>
      <strong>{value}</strong>
      {note && <small>{note}</small>}
    </div>
  );
}
export function Section({
  title,
  children,
  action,
}: {
  title: string;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <section className="fin-section">
      <div className="fin-section-head">
        <h2>{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}
export function Modal({
  title,
  description,
  children,
  onClose,
}: {
  title: string;
  description: string;
  children: ReactNode;
  onClose: () => void;
}) {
  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v) onClose();
      }}
    >
      <DialogContent className="fin-dialog">
        <DialogTitle className="font-serif text-3xl tracking-normal">{title}</DialogTitle>
        <DialogDescription>{description}</DialogDescription>
        {children}
      </DialogContent>
    </Dialog>
  );
}
export function Field({
  label,
  value,
  onChange,
  type = "text",
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  type?: string;
}) {
  return (
    <label className="fin-field">
      <span>{label}</span>
      <input
        className="field"
        type={type}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  );
}
export function SearchField({
  value,
  onChange,
  label = "Search records",
}: {
  value: string;
  onChange: (v: string) => void;
  label?: string;
}) {
  return (
    <label className="fin-search">
      <Search size={16} />
      <input
        aria-label={label}
        placeholder={label}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  );
}
export function PaymentTable({
  payments,
  onSelect,
}: {
  payments: Payment[];
  onSelect: (p: Payment) => void;
}) {
  return (
    <div className="fin-table-scroll">
      <table className="fin-table">
        <thead>
          <tr>
            <th>Transaction / reference</th>
            <th>Date</th>
            <th>Amount</th>
            <th>Status</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {payments.map((p) => (
            <tr key={p.id}>
              <td>
                <strong>{p.kind}</strong>
                <small>{p.id}</small>
              </td>
              <td>{p.date}</td>
              <td className="tabular-nums">{currency(p.amount)}</td>
              <td>
                <Status>{p.status}</Status>
              </td>
              <td>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`View ${p.id}`}
                  onClick={() => onSelect(p)}
                >
                  <ChevronRight />
                </Button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {!payments.length && <div className="fin-empty">No transactions match your filters.</div>}
    </div>
  );
}
export function downloadReceipt(p: Payment, company: string) {
  const text = `KALIZA — SAMPLE ${p.kind === "Subscription" ? "INVOICE" : "RECEIPT"}\nNot a fiscal document. No real payment.\n\n${company}\n${p.id} · ${p.date}\n${p.kind}: ${currency(p.amount)}\nStatus: ${p.status}\n${p.reference}\n${p.kind === "Advertising deposit" ? `Management fee: ${currency(p.fee)}\nAdvertising allocation: ${currency(p.amount - p.fee)}` : ""}`;
  const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `Kaliza-${p.id}-sample.txt`;
  a.click();
  URL.revokeObjectURL(url);
}
export function PaymentDetail({
  payment,
  company,
  onClose,
  children,
}: {
  payment: Payment;
  company: string;
  onClose: () => void;
  children?: ReactNode;
}) {
  return (
    <Modal
      title={payment.kind}
      description={`${payment.id} · ${payment.date} · Sample record`}
      onClose={onClose}
    >
      <div className="fin-detail-total">
        {currency(payment.amount)} <Status>{payment.status}</Status>
      </div>
      <dl className="fin-dl">
        <dt>Business</dt>
        <dd>{company}</dd>
        <dt>Reference</dt>
        <dd>{payment.reference}</dd>
        {payment.kind === "Advertising deposit" && (
          <>
            <dt>Management fee</dt>
            <dd>{currency(payment.fee)}</dd>
            <dt>Advertising allocation</dt>
            <dd>
              {payment.status === "Settled"
                ? currency(payment.amount - payment.fee)
                : "Not allocated"}
            </dd>
          </>
        )}
        {["Withdrawal", "Refund"].includes(payment.kind) && (
          <>
            <dt>Processing</dt>
            <dd>2–3 business days after manual review</dd>
            <dt>Management fee</dt>
            <dd>Not reversed by this request</dd>
          </>
        )}
      </dl>
      {children}
      {payment.status === "Settled" && (
        <Button variant="outline" onClick={() => downloadReceipt(payment, company)}>
          <ArrowDownToLine />
          Download sample {payment.kind === "Subscription" ? "invoice" : "receipt"}
        </Button>
      )}
    </Modal>
  );
}
