import { useState } from "react";
import { currency, dateLabel, request, statusLabel } from "./api";
import { daysUntilRenewal } from "./TrackedRenewal";

const indiaTime = new Intl.DateTimeFormat("en-IN", {
  dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata"
});
export const billingTime = value => indiaTime.format(new Date(value)) + " IST";

export function SubscriptionTools({ subscription, stripeEnabled, action, busy }) {
  if (subscription.billingMode === "demo" && stripeEnabled && subscription.status !== "canceled") {
    return <section className="inset fields">
      <h3>Sandbox retry card</h3>
      <p className="muted">{subscription.retryCardLast4 ? "Card ending in " + subscription.retryCardLast4 :
        subscription.retryCardReady ? "A test card is saved." : "Authorize a Stripe test card for automatic retries."}</p>
      <button disabled={busy} onClick={() => action(async () => {
        const { url } = await request("/payments/subscriptions/" + subscription.id + "/retry-card", { method: "POST" });
        window.location.assign(url);
      })}>{subscription.retryCardReady ? "Replace retry card" : "Set up retry card"}</button>
    </section>;
  }
  if (subscription.billingMode !== "ledger" || subscription.status !== "active" || !subscription.nextBillingDate) return null;
  return <section className="inset fields">
    <h3>Automatic invoices</h3>
    <p className="muted">Next billing date {dateLabel(subscription.nextBillingDate)} · {currency(subscription.priceInPaise)}</p>
    <button disabled={busy} aria-pressed={subscription.autoInvoice} onClick={() => action(async () => {
      const { enabled } = await request("/subscriptions/" + subscription.id + "/automatic-invoices", {
        method: "PATCH", data: { enabled: !subscription.autoInvoice }
      });
      return enabled ? "Automatic invoicing enabled." : "Automatic invoicing paused.";
    })}>{subscription.autoInvoice ? "Pause automatic invoices" : "Enable automatic invoices"}</button>
  </section>;
}

export function InvoiceActivity({ invoice, payments }) {
  const id = invoice.id || invoice._id;
  const events = payments.filter(payment => (payment.invoice?._id || payment.invoice) === id)
    .map(payment => ({
      time: payment.occurredAt || payment.createdAt, id: payment._id,
      title: (payment.attemptKind === "retry" ? "Automatic retry " : "Payment ") + statusLabel(payment.status)
    }));
  if (invoice.firstFailedAt && !events.some(event => event.title === "Payment failed")) {
    events.push({ id: "first-failure", title: "First payment failed", time: invoice.firstFailedAt });
  }
  if (invoice.dunningStatus === "recovered" && invoice.paidAt) events.push({ id: "recovery", title: "Invoice recovered", time: invoice.paidAt });
  if (invoice.nextRetryAt) events.push({ id: "next", title: "Next retry scheduled", time: invoice.nextRetryAt });
  return <details className="invoice-activity"><summary>Activity</summary>
    {events.length ? <ol>{events.sort((a, b) => new Date(a.time) - new Date(b.time)).map(event =>
      <li key={event.id}>{event.title}<small>{billingTime(event.time)}</small></li>)}</ol> : <small>No payment activity yet.</small>}
  </details>;
}

export function NotificationHistory({ notices }) {
  return <section className="panel"><h2>Notification history</h2>
    {notices.length ? <ul className="plain-list billing-events">{notices.map(item =>
      <li key={item.id}><div><strong>{item.title}</strong><small>{item.type === "renewal" ? "Renewal reminder" : "Failed-payment email"} · {billingTime(item.updatedAt)}</small></div>
      <span className="pill">{item.state === "accepted" ? "Accepted by provider" : statusLabel(item.state)}</span></li>)}</ul> :
      <p className="muted">No billing notifications have been recorded.</p>}
  </section>;
}

export function BillsCalendar({ subscriptions, invoices }) {
  const [range, setRange] = useState(7);
  const events = subscriptions.filter(item => item.status !== "canceled" && item.billingMode !== "demo")
    .map(item => ({ id: item.id, title: item.name, date: item.nextBillingDate, amount: item.priceInPaise, type: "Renewal" }));
  for (const item of invoices) {
    const id = item.id || item._id;
    if (item.status === "open" || item.status === "past_due") events.push({
      id, title: item.description, date: item.dueDate, amount: item.amountInPaise, type: "Invoice due",
      sandbox: item.paymentEnvironment === "sandbox" || item.description?.startsWith("Sandbox demo")
    });
    if (item.nextRetryAt) events.push({ id: "retry-" + id, title: item.description,
      date: item.nextRetryAt, type: "Payment retry", sandbox: item.paymentEnvironment === "sandbox" });
  }
  const upcoming = events.filter(item => {
    const days = daysUntilRenewal(item.date);
    return days >= 0 && days < range;
  }).sort((a, b) => a.date.localeCompare(b.date));
  const total = upcoming.reduce((sum, event) => sum + (event.sandbox ? 0 : event.amount || 0), 0);
  return <section className="panel">
    <header className="page-heading"><div><h2>Upcoming bills</h2>
      <p className="muted">{currency(total)} in upcoming renewals and invoices</p></div>
      <label>Window<select value={range} onChange={event => setRange(Number(event.target.value))}>
        <option value={7}>Next 7 days</option><option value={30}>Next 30 days</option>
      </select></label></header>
    {upcoming.length ? <ul className="plain-list billing-events">{upcoming.map(event =>
      <li key={event.id}><div><strong>{event.title}</strong><small>{event.type} · {event.type === "Payment retry" ? billingTime(event.date) : dateLabel(event.date)}{event.sandbox ? " · Sandbox" : ""}</small></div>
      {event.amount != null && <strong>{currency(event.amount)}</strong>}</li>)}</ul> :
      <p className="muted">No upcoming billing events in this window.</p>}
  </section>;
}
