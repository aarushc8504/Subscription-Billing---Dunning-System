import { useEffect, useState } from "react";
import { currency, dateLabel, request } from "./api";
import { billingTime } from "./BillingTools";

const outcomes = { all: "All", paid: "Paid", failed: "Failed", recovered: "Recovered" };
const badges = { paid: "succeeded", failed: "failed", recovered: "active" };
const batchSize = 8;

function AttemptHistory({ activity }) {
  return <>
    <p className="timeline-current">
      Current outcome <strong className={"pill " + badges[activity.outcome]}>{outcomes[activity.outcome]}</strong>
    </p>
    <ol className="timeline-attempts">
      {activity.attempts.map(attempt => <li key={attempt.id}>
        <div><strong>{attempt.kind === "retry" ? "Automatic retry" : attempt.kind === "checkout" ? "Checkout" : "Payment attempt"}</strong>
          <small><time dateTime={attempt.date}>{billingTime(attempt.date)}</time></small></div>
        <span className={"pill " + attempt.status}>{attempt.status}</span>
      </li>)}
    </ol>
    {activity.retry?.date && <p className="timeline-retry">Next retry <time dateTime={activity.retry.date}>{billingTime(activity.retry.date)}</time></p>}
    {activity.retry?.status === "awaiting_payment_method" && <p className="timeline-retry">Waiting for a payment method.</p>}
    {activity.retry?.status === "exhausted" && <p className="timeline-retry">Scheduled retries have been exhausted.</p>}
  </>;
}

function TimelineEntry({ item, environment, index }) {
  const [expanded, setExpanded] = useState(false);
  const [response, setResponse] = useState(null);
  const invoiceId = item.invoiceId;
  const { date, dateOnly, amountInPaise, name, outcome, subscriptionId } = item;

  useEffect(() => {
    if (!expanded || !invoiceId || response) return;
    const controller = new AbortController();
    const query = new URLSearchParams({ environment });
    request("/analytics/report/invoices/" + invoiceId + "/activity?" + query, { signal: controller.signal })
      .then(activity => setResponse({ activity }))
      .catch(error => {
        if (error.name !== "AbortError") setResponse({ error: error.message });
      });
    return () => controller.abort();
  }, [expanded, invoiceId, environment, response]);

  const summary = <>
    <span className="timeline-entry-name"><strong>{name}</strong>
      <small><time dateTime={dateOnly ? date.slice(0, 10) : date}>{dateOnly ? dateLabel(date) : billingTime(date)}</time>
        {dateOnly && " · Renewal check-in"}</small></span>
    <span className={"pill " + badges[outcome]}>{outcomes[outcome]}</span>
    <span className="timeline-entry-amount">{Number.isSafeInteger(amountInPaise) ? currency(amountInPaise) :
      subscriptionId ? <a href={"/dashboard?subscription=" + subscriptionId}>Add missing amount</a> : "Amount unavailable"}</span>
  </>;

  return <li className={"timeline-item timeline-" + outcome} style={{ "--entry-delay": Math.min(index, 5) * 35 + "ms" }}>
    {invoiceId ? <details onToggle={event => setExpanded(event.currentTarget.open)}>
      <summary className="timeline-summary">{summary}
        <svg className="timeline-chevron" width="16" height="16" viewBox="0 0 24 24" fill="none"
          stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="m6 9 6 6 6-6" />
        </svg>
      </summary>
      <div className="timeline-details">
        {!response && <p role="status">Loading payment attempts…</p>}
        {response?.error && <div className="timeline-error">
          <p role="alert">{response.error}</p>
          <button className="report-controls" type="button" onClick={() => setResponse(null)}>Retry</button>
        </div>}
        {response?.activity && <AttemptHistory activity={response.activity} />}
      </div>
    </details> : <div className="timeline-summary">{summary}</div>}
  </li>;
}

export default function PaymentTimeline({ entries, environment }) {
  const [filter, setFilter] = useState("all");
  const [limit, setLimit] = useState(batchSize);
  const counts = { all: entries.length, paid: 0, failed: 0, recovered: 0 };
  for (const item of entries) counts[item.outcome]++;
  const filtered = filter === "all" ? entries : entries.filter(item => item.outcome === filter);
  const visible = filtered.slice(0, limit);

  function changeFilter(value) {
    setFilter(value);
    setLimit(batchSize);
  }

  return <section className="panel report-timeline" aria-labelledby="payment-timeline-heading">
    <h2 id="payment-timeline-heading">Payment &amp; recovery timeline</h2>
    <p className="muted">{environment === "live"
      ? "See paid renewal check-ins and the latest outcome of each Stripe invoice in this period. Open an invoice to see its payment and retry history."
      : "See each invoice’s latest outcome in this period. Open it to follow its full payment and retry history."}</p>
    <div className="timeline-filters report-controls" role="group" aria-label="Filter timeline by outcome">
      {Object.entries(outcomes).map(([value, label]) => <button key={value} type="button"
        aria-pressed={filter === value} onClick={() => changeFilter(value)}>
        {label} <span>{counts[value]}</span>
      </button>)}
    </div>
    <p className="timeline-count" aria-live="polite">
      {!entries.length ? "No payment activity in this period." : !filtered.length ? "No payments match this filter." :
        "Showing " + visible.length + " of " + filtered.length + (filtered.length === 1 ? " entry." : " entries.")}
    </p>
    {visible.length > 0 && <ol className="timeline-list" key={filter}>
      {visible.map((item, index) => <TimelineEntry key={item.id} item={item} environment={environment} index={index} />)}
    </ol>}
    {visible.length < filtered.length && <button className="report-controls" type="button" onClick={() => setLimit(value => value + batchSize)}>
      Show more activity
    </button>}
  </section>;
}
