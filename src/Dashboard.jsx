import { useEffect, useRef, useState } from "react";
import { currency, dateLabel, formFields, request, statusLabel, toPaise } from "./api";
import streamingProviders from "../shared/streaming-providers.json";
import ReceiptImport from "./ReceiptImport";
import PaymentRiskResult from "./PaymentRisk";
import SharedSplit from "./SharedSplit";
import IncomingShares from "./IncomingShares";
import TrackedRenewal, { daysUntilRenewal, RenewalEmailButton } from "./TrackedRenewal";
import { billingTime, BillsCalendar, InvoiceActivity, NotificationHistory, SubscriptionTools } from "./BillingTools";

function Status({ value }) {
  return <span className={"pill " + value}>{statusLabel(value)}</span>;
}

function Metrics({ info }) {
  const recovery = info.recoveryRate == null ? "—" : new Intl.NumberFormat("en-IN", {
    style: "percent", maximumFractionDigits: 1
  }).format(info.recoveryRate);
  return <div className="metrics" aria-label="Billing analytics">
      <div className="panel metric"><span>Active monthly billing</span><strong>{currency(info.monthlyTotalPaise)}</strong></div>
      <div className="panel metric"><span>Outstanding invoices</span><strong>{info.outstandingCount}</strong><small>{currency(info.outstandingPaise)} outstanding</small></div>
      <div className="panel metric"><span>Failed payment attempts</span><strong>{info.failedPayments}</strong></div>
      <div className="panel metric"><span>Recovery rate</span><strong>{recovery}</strong><small>{info.failedInvoices ? info.recoveredInvoices + " of " + info.failedInvoices + " invoices" : "No failed invoices"}</small></div>
  </div>;
}

function SubscriptionStatus({ counts, hasDemo }) {
  const statuses = Object.entries(counts);
  return <section className="panel status-summary">
      <h2>Subscription status</h2>
      {statuses.length ? <>
        <div className="status-bar" aria-hidden="true">
          {statuses.map(([status, count]) => <span key={status}
            className={status} style={{ flex: count }} />)}
        </div>
        <div className="cluster">
          {statuses.map(([status, count]) => <span className="muted" key={status}><Status value={status} /> {count}</span>)}
        </div>
      </> : <p className="muted">{hasDemo ? "No non-demo subscriptions yet." : "No subscriptions have been added."}</p>}
      {hasDemo && <small>Sandbox demos are excluded from monthly billing and subscription counts.</small>}
  </section>;
}

function SubscriptionForm({ action, busy, close }) {
  const [provider, setProvider] = useState("");
  const [draft, setDraft] = useState({ name: "", price: "", billingInterval: "month",
    currentPeriodStart: "", nextBillingDate: "" });
  const [demo, setDemo] = useState(false);
  const [browseProviders, setBrowseProviders] = useState(false);
  const [providerSearch, setProviderSearch] = useState("");
  const [showImport, setShowImport] = useState(false);
  const [imported, setImported] = useState(false);
  const external = provider && !demo;
  const selectedService = streamingProviders[provider];
  const providers = Object.entries(streamingProviders);
  const visibleProviders = browseProviders
    ? providers.filter(([key, service]) => (service.name + " " + key).toLowerCase().includes(providerSearch.trim().toLowerCase()))
    : providers.filter(([key], index) => index < 5 || key === provider);

  function chooseProvider(key) {
    setProvider(key);
    if (key !== provider) setDraft(current => ({
      ...(imported ? { price: "", billingInterval: "month", currentPeriodStart: "", nextBillingDate: "" } : current),
      name: streamingProviders[key]?.name || ""
    }));
    setDemo(false);
    setImported(false);
  }

  function updateField(event) {
    const { name, value } = event.target;
    setDraft(current => ({ ...current, [name]: value }));
  }

  function applyReceipt({ provider: receiptProvider, ...fields }) {
    setProvider(receiptProvider);
    setDraft({ ...fields, name: streamingProviders[receiptProvider].name });
    setDemo(false);
    setShowImport(false);
    setImported(true);
  }

  return <form className="panel fields" onSubmit={event => {
    event.preventDefault();
    const { price, ...fields } = formFields(event);
    action(async () => {
      const result = await request("/subscriptions", { method: "POST", data: {
        ...fields, priceInPaise: toPaise(price),
        ...(provider && { streamingProvider: provider, billingMode: demo ? "demo" : "external" })
      } });
      close(result.subscription._id);
      return demo ? "Sandbox demo subscription created." : external ? "Subscription added to your tracker." : "Subscription created.";
    });
  }}>
    <h2>Add a subscription</h2>
    {browseProviders && <label>Find a service<input type="search" value={providerSearch}
      onChange={event => setProviderSearch(event.target.value)} /></label>}
    <div className="actions" role="group" aria-label="Subscription service shortcuts">
      {visibleProviders.map(([key, service]) =>
        <button key={key} type="button" aria-pressed={provider === key} disabled={busy}
          onClick={() => chooseProvider(key)}>{service.name}</button>)}
      <button type="button" aria-expanded={browseProviders} onClick={() => setBrowseProviders(value => !value)}>
        {browseProviders ? "Show fewer services" : "Browse more services"}
      </button>
      {provider && <button type="button" disabled={busy} onClick={() => chooseProvider("")}>Use custom subscription</button>}
      <button type="button" aria-expanded={showImport} disabled={busy}
        onClick={() => setShowImport(value => !value)}>{showImport ? "Close receipt import" : "Import receipt"}</button>
    </div>
    {browseProviders && visibleProviders.length === 0 && <p className="muted">No services match your search.</p>}
    {showImport && <ReceiptImport provider={provider} onImport={applyReceipt} />}
    {imported && <p className="muted" role="status">Review the imported fields and fill in any missing details before saving.</p>}
    {provider && <>
      <label className="check"><input type="checkbox" checked={demo} onChange={event => setDemo(event.target.checked)} />
        Use for sandbox demo</label>
      <p className="muted">{demo ? "Enter a test amount and dates to demo invoicing and payment recovery." :
        "Enter the amount and dates from your provider’s receipt."}</p>
      {external && <a href={selectedService.billingUrl} target="_blank" rel="noopener noreferrer">
        {selectedService.billingLabel || (selectedService.billingHelp ? "Open billing help" : "Open account or billing page")}
      </a>}
      {external && selectedService.billingHint && <p className="muted">{selectedService.billingHint}</p>}
    </>}
    <div className="form-grid">
      <label>Subscription name<input name="name" required maxLength={80} value={draft.name} onChange={updateField} /></label>
      <label>Billing interval<select name="billingInterval" required value={draft.billingInterval} onChange={updateField}>
        <option value="">Choose a billing interval</option>
        <option value="month">Monthly</option><option value="year">Yearly</option>
      </select></label>
      <label>Amount per billing period (₹)<input name="price" inputMode="decimal"
        required maxLength={10} value={draft.price} onChange={updateField} /></label>
      <label>Billing period starts<input name="currentPeriodStart" type="date" required value={draft.currentPeriodStart} onChange={updateField} /></label>
      <label>Next billing date<input name="nextBillingDate" type="date" required value={draft.nextBillingDate} onChange={updateField} /></label>
    </div>
    <div className="actions"><button className="primary" disabled={busy}>Create subscription</button>
      <button type="button" disabled={busy} onClick={() => close()}>Cancel</button></div>
  </form>;
}

function InvoiceForm({ subscription, renewal, action, busy, close }) {
  const start = renewal ? subscription.nextBillingDate : subscription.currentPeriodStart;
  const end = renewal ? subscription.nextRenewalPeriodEnd : subscription.nextBillingDate;
  return <form className="fields inset" onSubmit={event => {
    event.preventDefault();
    const data = formFields(event);
    action(async () => {
      await request("/invoices/generate", { method: "POST", data: { ...data, subscriptionId: subscription.id } });
      close();
      return "Invoice generated.";
    });
  }}>
    <h3>Generate invoice</h3>
    <div className="form-grid">
      <label>Billing period starts<input type="date" name="billingPeriodStart" required defaultValue={start?.slice(0, 10)} /></label>
      <label>Billing period ends<input type="date" name="billingPeriodEnd" required defaultValue={end?.slice(0, 10)} /></label>
      <label>Payment due<input type="date" name="dueDate" required defaultValue={start?.slice(0, 10)} /></label>
    </div>
    <div className="actions"><button className="primary" disabled={busy}>Generate invoice</button>
      <button type="button" disabled={busy} onClick={close}>Cancel</button></div>
  </form>;
}

function SubscriptionPriceForm({ subscription, action, busy, close }) {
  const tracked = subscription.billingMode === "external";
  return <form className="fields inset" id="subscription-price" onSubmit={event => {
    event.preventDefault();
    const { price } = formFields(event);
    action(async () => {
      await request("/subscriptions/" + subscription.id + "/price", {
        method: "PATCH", data: { priceInPaise: toPaise(price) }
      });
      close();
      return "Subscription price updated.";
    });
  }}>
    <h3>Edit subscription price</h3>
    <label>{subscription.billingInterval === "year" ? "Yearly" : "Monthly"} price (₹)
      <input name="price" inputMode="decimal" pattern="[0-9]+([.][0-9]{1,2})?" required maxLength={9}
        defaultValue={(subscription.priceInPaise / 100).toFixed(2)} disabled={busy} />
    </label>
    <p className="muted">{tracked
      ? "Ledger uses this amount for new renewal check-ins. To change what you pay, manage billing with your provider."
      : "Ledger uses this amount for new invoices. Existing invoices keep their original amounts."}</p>
    <div className="actions">
      <button className="primary" disabled={busy}>Save price</button>
      <button type="button" disabled={busy} onClick={close}>Cancel</button>
    </div>
  </form>;
}

function Plans({ subscription, plans, changes, action, busy }) {
  const [planName, setPlanName] = useState("");
  const plan = plans.find(item => item.planName === planName);
  const start = +new Date(subscription.currentPeriodStart);
  const end = +new Date(subscription.nextBillingDate);
  const remaining = end > start ? Math.max(0, Math.min(1, (end - Date.now()) / (end - start))) : 0;
  const estimate = plan ? Math.round((plan.priceInPaise - subscription.priceInPaise) * remaining) : 0;

  function changePlan(event) {
    event.preventDefault();
    if (!window.confirm("Change the subscription to " + planName + "?")) return;
    action(async () => {
      await request("/subscriptions/" + subscription.id + "/change-plan", { method: "POST", data: { planName } });
      setPlanName("");
      return "Plan changed.";
    });
  }

  function addPlan(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = formFields(event);
    action(async () => {
      await request("/subscriptions/" + subscription.id + "/plans", { method: "PUT", data: {
        plans: [...plans, { planName: fields.planName, priceInPaise: toPaise(fields.price) }]
      } });
      form.reset();
      return "Alternative plan saved.";
    });
  }

  function removePlan(item) {
    action(async () => {
      await request("/subscriptions/" + subscription.id + "/plans", { method: "PUT", data: {
        plans: plans.filter(row => row.planName !== item.planName)
      } });
      if (planName === item.planName) setPlanName("");
      return "Alternative plan removed.";
    });
  }

  return <section className="inset">
    <h3>Plans and changes</h3>
    {subscription.status === "active" && <>
      {plans.length > 0 && <>
        <form className="fields" onSubmit={changePlan}>
          <label>Switch to another plan<select required value={planName} onChange={event => setPlanName(event.target.value)}>
            <option value="">Select a plan</option>
            {plans.filter(item => item.planName !== subscription.planName).map(item =>
              <option value={item.planName} key={item.planName}>{item.planName} · {currency(item.priceInPaise)}</option>)}
          </select></label>
          {plan && <p className="muted">Estimated adjustment {currency(Math.abs(estimate))}{estimate === 0 ? "" : estimate > 0 ? " charge" : " credit"}.</p>}
          <button className="primary" disabled={busy || !plan}>Confirm plan change</button>
        </form>
        <ul className="plan-list">{plans.map(item => <li key={item.planName}>
          <span>{item.planName} · {currency(item.priceInPaise)}</span>
          <button disabled={busy} onClick={() => removePlan(item)} aria-label={"Remove " + item.planName}>Remove</button>
        </li>)}</ul>
      </>}
      <form className="fields" onSubmit={addPlan}>
        <div className="form-grid">
          <label>Alternative plan name<input name="planName" maxLength={80} required /></label>
          <label>Amount per billing period (₹)<input name="price" inputMode="decimal" maxLength={10} required /></label>
        </div>
        <button disabled={busy}>Save alternative plan</button>
      </form>
    </>}
    {changes.length ? <ul className="plain-list">{changes.map(change => <li key={change._id || change.id}>
      {dateLabel(change.createdAt)} · {change.oldPlanName} to {change.newPlanName}
      {change.adjustmentType !== "none" && " · " + currency(change.adjustmentInPaise) + " " + change.adjustmentType}
    </li>)}</ul> : <p className="muted">No plan changes recorded.</p>}
  </section>;
}

function InvoiceTable({ invoices, action, busy, stripeEnabled, payments, subscriptions, subscription, onCheckout }) {
  const [checkoutId, setCheckoutId] = useState("");
  if (!invoices.length) return <p className="muted">No invoices found.</p>;

  function checkout(event, id) {
    event.preventDefault();
    const saveCard = formFields(event).saveCard === "on";
    action(async () => {
      const result = await request("/payments/" + id + "/checkout", { method: "POST", data: { saveCard } });
      if (result.paymentConfirmed) {
        setCheckoutId("");
        return "Stripe payment confirmed.";
      }
      onCheckout?.(id);
      window.location.assign(result.checkoutUrl);
    });
  }

  return <div className="table-scroll"><table>
    <thead><tr><th>Invoice</th><th>Amount</th><th>Status</th><th>Retry</th><th>Payment</th></tr></thead>
    <tbody>{invoices.map(invoice => {
      const id = invoice.id || invoice._id;
      const ownerSubscription = subscription || subscriptions?.find(item => item.id === (invoice.subscription?._id || invoice.subscription));
      const open = ["open", "past_due"].includes(invoice.status);
      const canPay = stripeEnabled && open && invoice.amountInPaise > 0 && +new Date(invoice.billingPeriodStart) <= Date.now();
      return <tr key={id}>
        <td><strong>{invoice.description}</strong><small>Due {dateLabel(invoice.dueDate)}</small>
          {invoice.billingPeriodStart && invoice.billingPeriodEnd && <small>
            Billing period {dateLabel(invoice.billingPeriodStart)} – {dateLabel(invoice.billingPeriodEnd)}
          </small>}
          <InvoiceActivity invoice={invoice} payments={payments} /></td>
        <td>{currency(invoice.amountInPaise)}</td>
        <td><Status value={invoice.status} />
          {invoice.paymentProvider === "mock" && <small>Development simulation</small>}
          {invoice.paymentEnvironment === "sandbox" && <small>Stripe sandbox</small>}</td>
        <td>{invoice.nextRetryAt ? <>
          <strong>Scheduled</strong><small>{billingTime(invoice.nextRetryAt)}</small>
          {stripeEnabled && ownerSubscription?.billingMode === "demo" && ownerSubscription.retryCardReady &&
            ownerSubscription.status !== "canceled" && invoice.paymentEnvironment === "sandbox" &&
            <button disabled={busy} onClick={() => action(async () => {
              const result = await request("/payments/" + id + "/run-demo-retry", { method: "POST" });
              return result.status === "recovered" ? "Sandbox invoice recovered." : "Sandbox retry status updated.";
            })}>Run scheduled retry now</button>}
        </> : invoice.dunningStatus === "awaiting_payment_method" ? "Needs a saved card" : statusLabel(invoice.dunningStatus)}</td>
        <td>{canPay && (checkoutId === id ?
          <form className="fields checkout" onSubmit={event => checkout(event, id)}>
            <label className="check"><input name="saveCard" type="checkbox" /> Allow scheduled sandbox retries for this subscription</label>
            <button disabled={busy} className="primary">Continue to Stripe</button>
            <button type="button" onClick={() => setCheckoutId("")}>Cancel</button>
          </form> : <button disabled={busy} onClick={() => setCheckoutId(id)}>Pay in sandbox</button>)}</td>
      </tr>;
    })}</tbody>
  </table></div>;
}

export default function Dashboard({ mobile = false, initialSubscription = "", startCreating = false, onBillingChange }) {
  const [base, setBase] = useState(null);
  const [detail, setDetail] = useState(null);
  const [risk, setRisk] = useState(null);
  const [current, setCurrent] = useState(() => initialSubscription || new URLSearchParams(window.location.search).get("subscription") || "");
  const [view, setView] = useState("subscriptions");
  const [search, setSearch] = useState("");
  const [showCreate, setShowCreate] = useState(startCreating);
  const [showInvoice, setShowInvoice] = useState(false);
  const [showPlans, setShowPlans] = useState(false);
  const [showPrice, setShowPrice] = useState(false);
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [detailError, setDetailError] = useState("");
  const [status, setStatus] = useState("");
  const cardSetupHandled = useRef(false);
  const pendingCheckout = useRef(null);
  const returnedInvoice = new URLSearchParams(window.location.search).get("invoice");

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const id = params.get("cardSubscription");
    const sessionId = params.get("setup_session");
    if (!id || !sessionId || cardSetupHandled.current) return;
    cardSetupHandled.current = true;
    setCurrent(id);
    setBusy(true);
    request("/payments/subscriptions/" + id + "/confirm-retry-card", { method: "POST", data: { sessionId } })
      .then(({ last4 }) => {
        if (!last4) throw new Error("Stripe did not confirm a saved test card.");
        window.history.replaceState(null, "", window.location.pathname);
        setStatus("Test card ending in " + last4 + " saved.");
        setRevision(value => value + 1);
      }).catch(err => setError(err.message)).finally(() => setBusy(false));
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const get = path => request(path, { signal: controller.signal });
    Promise.all([get("/subscriptions"), get("/analytics"), get("/payments"), get("/invoices"), get("/payments/notifications")])
      .then(([subscriptions, analytics, payments, invoices, notices]) => {
        setBase({ subscriptions: subscriptions.subscriptions, analytics, payments: payments.payments,
          invoices: invoices.invoices, notices: notices.notices });
        setCurrent(id => subscriptions.subscriptions.some(sub => sub.id === id) ? id : mobile ? "" : subscriptions.subscriptions[0]?.id || "");
      }).catch(err => { if (err.name !== "AbortError") setError(err.message); });
    return () => controller.abort();
  }, [revision, mobile]);

  useEffect(() => {
    if (!mobile) return;
    function resume() {
      const id = pendingCheckout.current;
      setRevision(value => value + 1);
      if (!id) return;
      request("/payments/" + id + "/confirm-checkout", { method: "POST" })
        .then(({ paymentConfirmed }) => {
          if (!paymentConfirmed) return;
          pendingCheckout.current = null;
          setStatus("Stripe payment confirmed.");
          setRevision(value => value + 1);
          onBillingChange?.();
        }).catch(err => { if (err.status !== 401) setError(err.message); });
    }
    window.addEventListener("ledger-android-checkout-return", resume);
    return () => window.removeEventListener("ledger-android-checkout-return", resume);
  }, [mobile, onBillingChange]);

  useEffect(() => {
    if (!current) return;
    const controller = new AbortController();
    const options = { signal: controller.signal };
    setDetail(null);
    setRisk(null);
    setDetailError("");
    Promise.all([
      request("/invoices/subscription/" + current + "/history", options),
      request("/subscriptions/" + current + "/plans", options),
      request("/subscriptions/" + current + "/changes", options)
    ]).then(([history, plans, changes]) => setDetail({
      id: current, invoices: history.invoices, plans: plans.plans, changes: changes.changes
    })).catch(err => { if (err.name !== "AbortError") setDetailError(err.message); });
    request("/analytics/subscriptions/" + current + "/risk", options)
      .then(result => setRisk({ ...result, id: current }))
      .catch(err => { if (err.name !== "AbortError") setRisk({ available: false, reason: err.message, id: current }); });
    return () => controller.abort();
  }, [current, revision]);

  async function action(work) {
    setBusy(true);
    setError("");
    setStatus("");
    try {
      const message = await work();
      if (message) {
        setStatus(message);
        setRevision(value => value + 1);
        onBillingChange?.();
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  function select(id) {
    setCurrent(id);
    setShowInvoice(false);
    setShowPlans(false);
    setShowPrice(false);
  }

  function refreshBilling() {
    if (!/^[a-f0-9]{24}$/i.test(returnedInvoice || "")) {
      setRevision(value => value + 1);
      return;
    }
    action(async () => {
      const { paymentConfirmed } = await request("/payments/" + returnedInvoice + "/confirm-checkout", { method: "POST" });
      return paymentConfirmed ? "Stripe payment confirmed." : "Stripe has not confirmed a successful payment for this checkout.";
    });
  }

  function cancelSubscription(subscription) {
    const external = subscription.billingMode === "external";
    if (!window.confirm((external ? "Stop tracking " : "Cancel ") + subscription.name + "?")) return;
    action(async () => {
      await request("/subscriptions/" + subscription.id + "/cancel", { method: "PATCH" });
      return external ? "Subscription tracking stopped." : "Subscription canceled.";
    });
  }

  function deleteSubscription(subscription) {
    if (!window.confirm(`Delete ${subscription.name} from your subscriptions? Invoice and payment history will stay available.`)) return;
    action(async () => {
      await request("/subscriptions/" + subscription.id, { method: "DELETE" });
      return "Subscription deleted.";
    });
  }

  const subscription = base?.subscriptions.find(item => item.id === current);
  const trackedProvider = subscription?.billingMode === "external" && streamingProviders[subscription.streamingProvider];
  const stripeEnabled = base?.analytics.stripeSandboxEnabled;
  const renewingSandbox = subscription?.billingMode === "demo" && subscription.nextRenewalPeriodEnd &&
    detail?.id === current && detail.invoices.some(invoice => invoice.status === "paid" &&
      !invoice.description?.startsWith("Sandbox demo · Proration - ") && invoice.billingPeriodEnd === subscription.nextBillingDate);
  const renewals = (base?.subscriptions || []).filter(item => {
    const days = daysUntilRenewal(item.nextBillingDate);
    return item.status !== "canceled" && days <= 3 &&
      (item.billingMode === "external" || (item.billingMode === "demo" && days >= 0));
  }).sort((a, b) => a.nextBillingDate.localeCompare(b.nextBillingDate));
  return <div className="dashboard">
    <header className="page-heading dashboard-header"><div><h1>Billing overview</h1>
      <p>{new Intl.DateTimeFormat("en-IN", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Kolkata" }).format(new Date())}</p></div>
      <button className="primary" aria-expanded={showCreate}
        onClick={() => { setView("subscriptions"); setShowCreate(value => !value); }}>Add subscription</button>
    </header>
    {error && <p className="error" role="alert">{error}</p>}
    {status && <p role="status" className="notice">{status}</p>}
    {returnedInvoice && !status &&
      <p className="notice">Returned from Stripe. Refresh billing to check the latest invoice status.</p>}
    {!base ? (error ? <button onClick={() => { setError(""); setRevision(value => value + 1); }}>Retry loading</button> : <p role="status">Loading billing records…</p>) : <>
      {!mobile && <><Metrics info={base.analytics} />
      <div className={renewals.length ? "dashboard-summary with-renewals" : "dashboard-summary"}>
      <SubscriptionStatus counts={base.analytics.subscriptions} hasDemo={base.subscriptions.some(item => item.billingMode === "demo")} />
      {renewals.length > 0 && <section className="panel" aria-label="Renewal reminders">
        <h2>Renewals to check</h2>
        <ul className="plain-list">{renewals.map(item => <li key={item.id}>
          <button onClick={() => { setView("subscriptions"); select(item.id); }}>{item.name}</button>
          <span>{item.billingMode === "demo" ? "Next cycle starts " :
            daysUntilRenewal(item.nextBillingDate) < 0 ? "Was due " : "Due "}{dateLabel(item.nextBillingDate)}</span>
          {item.billingMode === "demo" && <span className="pill sandbox-label">Sandbox</span>}
        </li>)}</ul>
      </section>}
      </div></>}
      <div className="records-toolbar"><nav className="tabs" aria-label="Billing records">
        {["subscriptions", "invoices", "payments", "calendar", "notifications", "shared"].map(tab =>
          <button aria-current={view === tab ? "page" : undefined} key={tab} onClick={() => setView(tab)}>
            {tab === "shared" ? "Shared with me" : tab}</button>)}
      </nav><button disabled={busy} onClick={refreshBilling}>Refresh billing</button></div>
      {view === "subscriptions" && <>
        {showCreate && <SubscriptionForm busy={busy} action={action} close={id => { setShowCreate(false); if (id) select(id); }} />}
        {!base.subscriptions.length ? <section className="panel empty">
          <h2>No subscriptions found</h2>
          <button onClick={() => setShowCreate(true)}>Add your first subscription</button>
        </section> : <div className="subscription-workspace">
          {(!mobile || !subscription) && <section className="panel subscription-list" aria-label="Choose a subscription">
          <h2>Subscriptions <span>{base.subscriptions.length}</span></h2>
          <input type="search" aria-label="Search subscriptions" placeholder="Search subscriptions" value={search} onChange={event => setSearch(event.target.value)} />
          {search && !base.subscriptions.some(item => item.name.toLowerCase().includes(search.trim().toLowerCase())) &&
            <p className="muted">No matching subscriptions.</p>}
          {base.subscriptions.filter(item => item.name.toLowerCase().includes(search.trim().toLowerCase())).map(item => <button
            className={"subscription " + (item.id === current ? "selected" : "")}
            aria-pressed={item.id === current} onClick={() => select(item.id)} key={item.id}>
            <span className="service-initial" aria-hidden="true">{item.name.slice(0, 1).toUpperCase()}</span>
            <strong>{item.name}</strong><span className="subscription-price">{currency(item.priceInPaise)} / {item.billingInterval === "year" ? "year" : "month"}</span>
            <span>{item.billingMode === "external" ?
              (item.billingInterval === "year" ? "Yearly" : "Monthly") : item.planName}</span>
            <span className="cluster"><Status value={item.status} />
              {item.billingMode === "external" && <span className="pill tracked-label">Tracked</span>}
              {item.billingMode === "demo" && <span className="pill sandbox-label">Sandbox</span>}</span>
          </button>)}</section>}
          {subscription && <section className="panel subscription-detail" key={subscription.id}>
            {mobile && <button className="phone-list-back" onClick={() => select("")}>‹ All subscriptions</button>}
            <div className="page-heading">
              <div>
                <h2>{subscription.name}</h2>
                {trackedProvider && subscription.currentPeriodStart &&
                  <p className="muted">Current period starts {dateLabel(subscription.currentPeriodStart)}</p>}
                <p className="muted">Next billing date {dateLabel(subscription.nextBillingDate)}</p>
              </div>
              <div className="actions">
                {subscription.status !== "canceled" &&
                  <button type="button" disabled={busy} aria-expanded={showPrice} aria-controls={showPrice ? "subscription-price" : undefined}
                    onClick={() => setShowPrice(value => !value)}>Edit price</button>}
                {trackedProvider && <a className="button primary" href={trackedProvider.billingUrl} target="_blank" rel="noopener noreferrer">
                  {trackedProvider.billingLabel || (trackedProvider.billingHelp ? "Billing help" : "Manage billing")}
                </a>}
                {!trackedProvider && subscription.status !== "canceled" &&
                  <button disabled={busy || (subscription.billingMode === "demo" && detail?.id !== current)}
                    onClick={() => setShowInvoice(value => !value)}>{renewingSandbox ? "Generate renewal invoice" : "Generate invoice"}</button>}
                {!trackedProvider && <button disabled={busy} onClick={() => setShowPlans(value => !value)}>Plans and changes</button>}
                {subscription.status !== "canceled" ?
                  <button disabled={busy} className="danger" onClick={() => cancelSubscription(subscription)}>
                    {trackedProvider ? "Stop tracking" : "Cancel subscription"}
                  </button> : <button disabled={busy} className="danger" onClick={() => deleteSubscription(subscription)}>Delete subscription</button>}
              </div>
            </div>
            {showPrice && <SubscriptionPriceForm subscription={subscription} action={action} busy={busy} close={() => setShowPrice(false)} />}
            {subscription.billingMode === "external" && <SharedSplit subscription={subscription} />}
            {trackedProvider ? <>
              <p className="muted">{trackedProvider.billingHint || trackedProvider.name + " handles billing. Ledger tracks your renewal date and cost."}</p>
              <TrackedRenewal key={subscription.nextBillingDate} subscription={subscription} action={action} busy={busy} />
            </> : <>
            {showInvoice && <InvoiceForm subscription={subscription} renewal={renewingSandbox} action={action} busy={busy} close={() => setShowInvoice(false)} />}
            {detailError && <p role="alert" className="error">{detailError}</p>}
            <SubscriptionTools subscription={subscription} stripeEnabled={stripeEnabled} action={action} busy={busy} />
            {showPlans && detail?.id === current && <Plans subscription={subscription} plans={detail.plans} changes={detail.changes} action={action} busy={busy} />}
            {subscription.billingMode === "demo" && subscription.status !== "canceled" && <section className="inset sandbox-notices">
              <div><h3>Sandbox notifications</h3><p className="muted">Email reminders before renewal and alerts for failed Stripe test payments.</p></div>
              <RenewalEmailButton subscription={subscription} action={action} busy={busy} />
            </section>}
            <h3>Invoice history</h3>
            {detail?.id === current ? <InvoiceTable invoices={detail.invoices} action={action} busy={busy} stripeEnabled={stripeEnabled}
              payments={base.payments} subscription={subscription} onCheckout={id => { pendingCheckout.current = id; }} /> :
              !detailError && <p role="status">Loading invoice history…</p>}
            <section className="inset">
              <h3>Payment failure risk</h3>
              <PaymentRiskResult risk={risk?.id === current ? risk : null} />
            </section>
            </>}
          </section>}
        </div>}
      </>}
      {view === "invoices" && <section className="panel"><h2>Invoices</h2>
        <InvoiceTable invoices={base.invoices} action={action} busy={busy} stripeEnabled={stripeEnabled}
          payments={base.payments} subscriptions={base.subscriptions} onCheckout={id => { pendingCheckout.current = id; }} /></section>}
      {view === "calendar" && <BillsCalendar subscriptions={base.subscriptions} invoices={base.invoices} />}
      {view === "notifications" && <NotificationHistory notices={base.notices} />}
      {view === "shared" && <IncomingShares />}
      {view === "payments" && <section className="panel"><h2>Payment attempts</h2>
        {base.payments.length ? <div className="table-scroll"><table>
          <thead><tr><th>Invoice</th><th>Amount</th><th>Outcome</th><th>Source</th><th>Date</th></tr></thead>
          <tbody>{base.payments.map(payment => <tr key={payment._id}>
            <td>{payment.invoice?.description || "Invoice"}</td><td>{currency(payment.amountInPaise)}</td>
            <td><Status value={payment.status} /></td>
            <td>{payment.provider === "mock" ? "Development simulation" : payment.environment === "sandbox" ? "Stripe sandbox" : "Stripe"}
              {payment.attemptKind === "retry" && <small>Automatic retry</small>}</td>
            <td>{dateLabel(payment.occurredAt || payment.createdAt)}</td>
          </tr>)}</tbody>
        </table></div> : <p className="muted">No payment attempts found.</p>}
      </section>}
    </>}
  </div>;
}
