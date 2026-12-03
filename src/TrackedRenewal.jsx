import { useId, useState } from "react";
import { currency, dateLabel, formFields, request, toPaise } from "./api";

const day = 86400000;

function indiaToday() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
}

export function daysUntilRenewal(date) {
  return (Date.parse(date?.slice(0, 10)) - Date.parse(indiaToday())) / day;
}

export function RenewalEmailButton({ subscription, action, busy }) {
  const demo = subscription.billingMode === "demo";
  const enabled = Boolean(subscription.renewalReminders);
  function toggle() {
    action(async () => {
      await request("/subscriptions/" + subscription.id + "/renewal-reminders", {
        method: "PATCH", data: { enabled: !enabled }
      });
      return (demo ? "Sandbox emails" : "Renewal email reminder") + (!enabled ? " enabled." : " disabled.");
    });
  }
  return <button type="button" disabled={busy} aria-pressed={enabled} onClick={toggle}>
    {demo ? (enabled ? "Turn off sandbox emails" : "Turn on sandbox emails") :
      (enabled ? "Turn off renewal email" : "Email me before renewal")}
  </button>;
}

export default function TrackedRenewal({ subscription, action, busy }) {
  const [paymentStep, setPaymentStep] = useState("");
  const [amountDueOn, setAmountDueOn] = useState("");
  const intervalLabelId = useId();
  const dueOn = subscription.nextBillingDate?.slice(0, 10);
  const today = indiaToday();
  const canUpdate = dueOn && subscription.status !== "canceled";
  const history = [...(subscription.renewalCheckIns || [])].reverse();
  const unpaid = history.some(item => item.dueOn === dueOn && item.response === "unpaid");
  const endpoint = "/subscriptions/" + subscription.id;

  function record(data) {
    action(async () => {
      await request(endpoint + "/renewal-check-ins", { method: "POST", data: { dueOn, ...data } });
      setPaymentStep("");
      return data.response === "paid" ? "Payment recorded and next renewal updated." : "Recorded as unpaid. You can mark it paid later.";
    });
  }

  function saveAmount(event, item) {
    event.preventDefault();
    const { amount } = formFields(event);
    action(async () => {
      await request(endpoint + "/renewal-check-ins/" + item.dueOn + "/amount", {
        method: "PATCH", data: { amountInPaise: toPaise(amount) }
      });
      setAmountDueOn("");
      return "Payment amount saved. It now counts toward spending in AI Reports.";
    });
  }

  return <section className="inset fields">
    <h3>Renewal check-in</h3>
    {canUpdate && <>
      <p className="muted">{unpaid ? "You marked this renewal unpaid." : "Did you pay the renewal due " + dateLabel(dueOn) + "?"}</p>
      <div className="actions">
        <button type="button" className="primary" disabled={busy || dueOn > today} aria-expanded={Boolean(paymentStep)}
          onClick={() => setPaymentStep(value => value ? "" : "timing")}>I paid</button>
        <button type="button" disabled={busy || unpaid} onClick={() => record({ response: "unpaid" })}>Not paid yet</button>
        <RenewalEmailButton subscription={subscription} action={action} busy={busy} />
      </div>
      <label>AutoPay at your provider
        <select disabled={busy} value={subscription.autopayStatus || "unknown"} onChange={event => {
          const status = event.target.value;
          action(async () => {
            await request(endpoint + "/autopay", { method: "PATCH", data: { status } });
            return "AutoPay preference saved.";
          });
        }}>
          <option value="unknown">Not sure</option>
          <option value="on">On</option>
          <option value="off">Off</option>
        </select>
      </label>
      <small>Update this if your provider’s setting changes. Renewal emails use this preference.</small>
      {dueOn > today && <p className="muted">You can record payment starting on the billing date.</p>}
      {paymentStep && <div className="actions" role="group" aria-label="Payment timing">
        <button type="button" disabled={busy} onClick={() => record({ response: "paid", paidOn: dueOn })}>
          On the billing date
        </button>
        <button type="button" disabled={busy || dueOn >= today} aria-expanded={paymentStep === "late"}
          onClick={() => setPaymentStep("late")}>On a different date</button>
      </div>}
      {paymentStep === "late" && <form className="fields" onSubmit={event => {
        event.preventDefault();
        const fields = formFields(event);
        record({ response: "paid", ...fields });
      }}>
        <label>New billing date<input type="date" name="paidOn" required defaultValue={today}
          min={new Date(Date.parse(dueOn) + day).toISOString().slice(0, 10)} max={today} /></label>
        <label><span id={intervalLabelId}>Billing interval</span><select name="billingInterval"
          aria-labelledby={intervalLabelId} defaultValue={subscription.billingInterval}>
          <option value="month">Monthly</option><option value="year">Yearly</option>
        </select></label>
        <button disabled={busy} className="primary">Save payment check-in</button>
      </form>}
    </>}
    {history.length > 0 && <section>
      <h4>Payment check-in history</h4>
      <ul className="plain-list">{history.map(item => <li key={item._id}>
        Due {dateLabel(item.dueOn)} · {item.response === "paid" ? "Paid " + dateLabel(item.paidOn) : "Marked unpaid"}
        {item.response === "paid" && (item.dueOn === item.paidOn ? " (on the billing date)" : " (different date)")}
        {item.response === "paid" && (item.amountInPaise == null ?
          amountDueOn === item.dueOn ?
            <form className="fields" onSubmit={event => saveAmount(event, item)}>
              <label>Amount paid from your receipt (₹)
                <input name="amount" inputMode="decimal" pattern="[0-9]+([.][0-9]{1,2})?" required maxLength={9} disabled={busy} />
              </label>
              <div className="actions">
                <button className="primary" disabled={busy}>Save amount</button>
                <button type="button" disabled={busy} onClick={() => setAmountDueOn("")}>Cancel</button>
              </div>
            </form> :
            <button type="button" disabled={busy} onClick={() => setAmountDueOn(item.dueOn)}
              aria-label={"Add amount for " + dateLabel(item.dueOn)}>Add amount</button> :
          <strong> · {currency(item.amountInPaise)}</strong>)}
      </li>)}</ul>
    </section>}
  </section>;
}
