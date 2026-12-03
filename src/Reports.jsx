import { useEffect, useState } from "react";
import { currency, dateLabel, request } from "./api";
import PaymentRiskResult from "./PaymentRisk";
import "./reports.css";

const monthTitle = new Intl.DateTimeFormat("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });
const indiaDate = new Intl.DateTimeFormat("en", { year: "numeric", month: "numeric", timeZone: "Asia/Kolkata" });
const subscriptionHref = id => "/dashboard?subscription=" + id;

function currentPeriod() {
  const parts = Object.fromEntries(indiaDate.formatToParts(new Date()).map(({ type, value }) => [type, value]));
  return { year: Number(parts.year), month: Number(parts.month) };
}

function SpendingChart({ trend, monthly, total }) {
  const [selected, setSelected] = useState(null);
  const max = Math.max(1, ...trend.map(bucket => bucket.amountInPaise));
  const bucket = trend[selected];
  return <section className="panel report-chart">
    <h2>Spending trend</h2>
    {total === 0 ? <p className="muted">There’s no recorded spending for this period.</p> : <>
      <p className="muted" aria-live="polite">
        {bucket ? (monthly ? "Days " : "") + bucket.label + " · " + currency(bucket.amountInPaise)
          : monthly ? "Select a week to see its total." : "Select a month to see its total."}
      </p>
      <div className="report-bars" style={{ "--bars": trend.length }}>
        {trend.map(({ label, amountInPaise }, index) => <button type="button" key={label} className="report-bar"
          title={label + " · " + currency(amountInPaise)}
          aria-label={(monthly ? "Days " : "") + label + ", " + currency(amountInPaise)}
          aria-pressed={index === selected} onClick={() => setSelected(index)}>
          <span className="report-bar-track" aria-hidden="true">
            <span style={{ "--bar-height": Math.round(100 * amountInPaise / max) + "%" }} />
          </span>
          <span className="report-bar-label">{label}</span>
        </button>)}
      </div>
      <table className="report-print-trend">
        <caption>Spending by {monthly ? "week" : "month"}</caption>
        <tbody>{trend.map(item => <tr key={item.label}><th scope="row">{item.label}</th><td>{currency(item.amountInPaise)}</td></tr>)}</tbody>
      </table>
    </>}
  </section>;
}

function Rankings({ subscriptions }) {
  const [sort, setSort] = useState("amount");
  const highest = [...subscriptions].filter(sub => sub.amountInPaise > 0)
    .sort((a, b) => b.amountInPaise - a.amountInPaise || a.name.localeCompare(b.name))[0];
  const sorted = [...subscriptions].sort((a, b) =>
    (sort === "amount" ? b.amountInPaise - a.amountInPaise || b.knownAmountCount - a.knownAmountCount : b.paidCount - a.paidCount) ||
    a.name.localeCompare(b.name));
  const mostPaid = subscriptions.reduce((max, sub) => Math.max(max, sub.paidCount), 0);
  const leaders = subscriptions.filter(sub => sub.paidCount === mostPaid).sort((a, b) => a.name.localeCompare(b.name));
  return <section className="panel report-rankings">
    <div className="report-section-head">
      <h2>Subscription rankings</h2>
      <div className="report-toggle report-controls" role="group" aria-label="Rank subscriptions by">
        <button aria-pressed={sort === "amount"} onClick={() => setSort("amount")}>Spend</button>
        <button aria-pressed={sort === "frequency"} onClick={() => setSort("frequency")}>Frequency</button>
      </div>
    </div>
    {subscriptions.length ? <>
      <div className="report-leaders">
        <div><span>Most frequently paid</span><strong>{leaders[0].name}{leaders.length > 1 ? " +" + (leaders.length - 1) + " tied" : ""}</strong>
          <small>{mostPaid} recorded {mostPaid === 1 ? "payment" : "payments"}{leaders.length > 1 ? " each" : ""}</small></div>
        <div><span>Highest recorded spend</span><strong>{highest?.name || "No spending recorded"}</strong>
          {highest && <small>{currency(highest.amountInPaise)}</small>}</div>
      </div>
      <div className="table-scroll"><table>
        <thead><tr><th scope="col">Subscription</th><th scope="col">Paid records</th><th scope="col">Recorded spend</th></tr></thead>
        <tbody>{sorted.map(sub => <tr key={sub.id}>
          <th scope="row">{sub.archived ? sub.name : <a href={subscriptionHref(sub.id)}>{sub.name}</a>}</th>
          <td>{sub.paidCount}</td><td>{sub.knownAmountCount ? currency(sub.amountInPaise) : "—"}</td>
        </tr>)}</tbody>
      </table></div>
      <small>Frequency counts completed payments and paid renewal check-ins.</small>
    </> : <p className="muted">No subscriptions have a paid record in this period.</p>}
  </section>;
}

function CardUsage({ cards, unknownCards }) {
  const top = cards[0];
  const tied = top ? cards.filter(card => card.count === top.count).length : 0;
  return <section className="panel report-cards">
    <h2>Most-used card</h2>
    {top ? <>
      <div className="report-card">
        <span>{top.brand === "card" ? "Card" : top.brand.replaceAll("_", " ")}</span>
        <strong>•••• {top.last4}</strong>
        <span>{top.count} successful {top.count === 1 ? "payment" : "payments"}{tied > 1 && " · " + tied + " cards tied"}</span>
      </div>
      {cards.length > 1 && <ul className="plain-list report-card-others">{cards.slice(1).map((card, index) =>
        <li key={index}><span>{card.brand} · •••• {card.last4}</span><strong>{card.count}</strong></li>)}</ul>}
    </> : <p className="muted">No card details were recorded for successful payments in this period.</p>}
    {unknownCards > 0 && <small>{unknownCards} successful {unknownCards === 1 ? "payment has" : "payments have"} no recorded card details.</small>}
  </section>;
}

function RiskReport({ subscriptions, environment }) {
  const [selected, setSelected] = useState(subscriptions[0]?.id || "");
  const current = subscriptions.find(sub => sub.id === selected) || subscriptions[0];
  const id = current?.id;
  const [result, setResult] = useState(null);
  const risk = result && result.id === id && result.environment === environment ? result.risk : null;

  useEffect(() => {
    if (!id) return;
    const controller = new AbortController();
    request("/analytics/subscriptions/" + id + "/risk?environment=" + environment, { signal: controller.signal })
      .then(risk => setResult({ id, environment, risk }))
      .catch(error => {
        if (error.name !== "AbortError") setResult({ id, environment, risk: { available: false, reason: error.message } });
      });
    return () => controller.abort();
  }, [id, environment]);

  return <section className="panel report-risk">
    <h2>AI payment risk</h2>
    <p className="muted">Estimates the chance that the next invoice’s first payment attempt will fail. It uses verified history through today.</p>
    {!current ? <p className="muted">No active Ledger-managed subscriptions in this view.</p> : <>
      <label className="report-controls">Subscription
        <select value={id} onChange={event => setSelected(event.target.value)}>
          {subscriptions.map(sub => <option key={sub.id} value={sub.id}>{sub.name}</option>)}
        </select>
      </label>
      <div className="inset">
        <h3>{current.name}</h3>
        <PaymentRiskResult risk={risk} />
        {risk?.evaluation && <small>
          Validated logistic regression · {risk.evaluation.trainingCount} training and {risk.evaluation.testCount} evaluation examples.
        </small>}
      </div>
    </>}
  </section>;
}

export default function Reports() {
  const [date, setDate] = useState(currentPeriod);
  const [period, setPeriod] = useState("month");
  const [environment, setEnvironment] = useState("live");
  const [revision, setRevision] = useState(0);
  const filter = new URLSearchParams({ ...date, period, environment }).toString();
  const key = filter + ":" + revision;
  const [result, setResult] = useState(null);
  const report = result?.key === key ? result.report : null;
  const error = result?.key === key ? result.error : "";
  const title = period === "month" ? monthTitle.format(new Date(Date.UTC(date.year, date.month - 1, 1))) : String(date.year);
  const today = currentPeriod();
  const latest = date.year === today.year && (period === "year" || date.month === today.month);

  useEffect(() => {
    const controller = new AbortController();
    request("/analytics/report?" + filter, { signal: controller.signal })
      .then(report => setResult({ key, report }))
      .catch(error => {
        if (error.name !== "AbortError") setResult({ key, error: error.message });
      });
    return () => controller.abort();
  }, [key, filter]);

  function move(direction) {
    const next = new Date(Date.UTC(date.year, date.month - 1 + direction * (period === "month" ? 1 : 12), 1));
    setDate({ year: next.getUTCFullYear(), month: next.getUTCMonth() + 1 });
  }

  function changePeriod(value) {
    if (value === "month" && date.year === today.year && date.month > today.month) setDate(today);
    setPeriod(value);
  }

  const totals = report?.totals;
  const testMode = environment === "sandbox";
  return <div className="billing-report">
    <header className="report-hero">
      <div><h1>AI billing report</h1><p>Subscription spending, payment activity, and risk estimates in one place.</p></div>
      <button className="report-controls" type="button" disabled={!report} onClick={() => window.print()}>Print / Save PDF</button>
    </header>
    <div className="report-toolbar">
      <div className="report-toggle report-controls" role="group" aria-label="Report period">
        <button aria-pressed={period === "month"} onClick={() => changePeriod("month")}>Monthly</button>
        <button aria-pressed={period === "year"} onClick={() => changePeriod("year")}>Yearly</button>
      </div>
      <div className="report-period">
        <button className="report-controls" aria-label="Previous period" disabled={date.year === 2000 && (period === "year" || date.month === 1)} onClick={() => move(-1)}>‹</button>
        <strong aria-live="polite">{title}</strong>
        <button className="report-controls" aria-label="Next period" disabled={latest} onClick={() => move(1)}>›</button>
      </div>
      <label className="report-controls">Data
        <select value={environment} onChange={event => setEnvironment(event.target.value)}>
          <option value="live">Real activity</option><option value="sandbox">Stripe sandbox</option>
        </select>
      </label>
      <button className="report-controls" type="button" onClick={() => setRevision(value => value + 1)}>Refresh</button>
    </div>
    <p className="report-context">{testMode ? "Stripe sandbox · Test activity only" : "Real activity · Stripe payments and recorded renewal check-ins"} · Dates in IST</p>
    {error && <p className="error" role="alert">{error}</p>}
    {!report && !error && <p className="panel" role="status">Loading billing report…</p>}
    {report && <>
      <section className="report-metrics" aria-label="Billing totals">
        <div><span>{testMode ? "Sandbox payment total" : "Recorded subscription spend"}</span><strong>{currency(totals.spendPaise)}</strong>
          <small>{report.subscriptions.length} {report.subscriptions.length === 1 ? "subscription paid" : "subscriptions paid"}</small></div>
        <div><span>Successful attempts</span><strong>{totals.succeeded}</strong><small>{totals.recovered} recovered after failure</small></div>
        <div><span>Failed attempts</span><strong>{totals.failed}</strong><small>Includes failed retries</small></div>
        <div><span>Outstanding invoices</span><strong>{totals.outstandingCount}</strong><small>{currency(totals.outstandingPaise)} due in this period</small></div>
      </section>
      {!testMode && totals.trackedPaid > 0 && <p className="report-context">
        {totals.trackedPaid} paid renewal {totals.trackedPaid === 1 ? "check-in" : "check-ins"} · {currency(totals.trackedSpendPaise)} in recorded renewal amounts.
        {totals.unknownTrackedAmounts > 0 && " Older check-ins without a saved amount count toward frequency only."}
      </p>}
      <div className="report-grid">
        <SpendingChart key={filter} trend={report.trend} monthly={period === "month"} total={totals.spendPaise} />
        <CardUsage cards={report.cards} unknownCards={totals.unknownCards} />
        <Rankings subscriptions={report.subscriptions} />
        <RiskReport subscriptions={report.riskSubscriptions} environment={environment} />
      </div>
      <section className="panel report-attention">
        <h2>Needs attention</h2>
        <p className="muted">Overdue items and upcoming activity in the next 30 days.</p>
        {report.attention.length ? <ul className="plain-list">{report.attention.map(item => <li key={item.id}>
          <div>{item.archived ? <strong>{item.name}</strong> : <a href={subscriptionHref(item.subscriptionId)}>{item.name}</a>}
            <small>{dateLabel(item.date)}</small></div>
          <span className="pill">{item.type}</span>
        </li>)}</ul> : <p className="muted">There’s no billing activity to follow up on right now.</p>}
      </section>
    </>}
  </div>;
}
