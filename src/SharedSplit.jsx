import { useEffect, useState } from "react";
import { currency, dateLabel, request } from "./api";
import "./shared-split.css";

function SplitSettings({ subscription, config, onSave, onClose, busy }) {
  const [members, setMembers] = useState(() => config?.members || [{ name: "", email: "" }]);
  const [daysBefore, setDaysBefore] = useState(config?.daysBefore ?? 2);
  const [paymentNote, setPaymentNote] = useState(config?.paymentNote ?? "");
  const [reminders, setReminders] = useState(config?.reminders ?? true);
  const people = members.length + 1;
  const share = Math.floor(subscription.priceInPaise / people);
  const extra = subscription.priceInPaise % people;
  const owner = share + Number(extra > 0);
  const preview = currency(share) + (extra ? "–" + currency(share + 1) : "");

  function edit(index, field, value) {
    setMembers(current => current.map((member, i) => i === index ? { ...member, [field]: value } : member));
  }

  return <form className="fields split-settings" onSubmit={event => {
    event.preventDefault();
    onSave({ members, daysBefore: Number(daysBefore), paymentNote, reminders });
  }}>
    <p className="split-estimate">
      <strong>{people} people including you</strong> · {preview} each · Your share {currency(owner)}
    </p>
    {members.map((member, index) => <fieldset key={index} className="split-member-fields">
      <legend>Friend {index + 1}</legend>
      <label>Name<input value={member.name} onChange={event => edit(index, "name", event.target.value)} required maxLength={80} disabled={busy} /></label>
      <label>Email<input type="email" value={member.email} onChange={event => edit(index, "email", event.target.value)} required maxLength={254} disabled={busy} /></label>
      <button type="button" disabled={busy || members.length === 1} onClick={() => setMembers(current => current.filter((_, i) => i !== index))}
        aria-label={"Remove friend " + (index + 1)}>Remove</button>
    </fieldset>)}
    <button type="button" disabled={busy || members.length >= 9} onClick={() => setMembers(current => [...current, { name: "", email: "" }])}>Add a friend</button>
    <label className="split-due">Days before renewal that shares are due
      <input type="number" min={0} max={14} value={daysBefore} onChange={event => setDaysBefore(event.target.value)} disabled={busy} required />
    </label>
    <label>Payment instructions (optional)
      <textarea value={paymentNote} onChange={event => setPaymentNote(event.target.value)} maxLength={500} rows={3} disabled={busy}
        placeholder="For example, pay me using our usual UPI method and reply when it’s done." />
    </label>
    <label className="check"><input type="checkbox" checked={reminders} onChange={event => setReminders(event.target.checked)} disabled={busy} />
      Email unpaid friends on the due date and again two days later.</label>
    {config && <small>Changes to shares, due dates, and instructions apply to future cycles. Reminder preferences apply immediately.</small>}
    <div className="actions">
      <button className="primary" disabled={busy}>{busy ? "Saving…" : "Save split"}</button>
      <button type="button" disabled={busy} onClick={onClose}>Cancel</button>
    </div>
  </form>;
}

export default function SharedSplit({ subscription }) {
  const path = "/shared-splits/" + subscription.id;
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState(null);
  const [cycleDate, setCycleDate] = useState("");
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    request(path, { signal: controller.signal })
      .then(setResult)
      .catch(err => { if (err.name !== "AbortError") setError(err.message); });
    return () => controller.abort();
  }, [path, open, subscription.nextBillingDate]);

  async function update(url, method, data, message) {
    setBusy(true);
    setStatus("");
    setError("");
    try {
      setResult(await request(path + url, { method, data }));
      setEditing(false);
      setStatus(message);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  const cycle = result?.cycles.find(item => item.renewalOn === cycleDate) || result?.cycles[0];
  const config = result?.config;
  const canEdit = ["active", "trialing"].includes(subscription.status) && Boolean(subscription.nextBillingDate);
  const collected = cycle?.members.reduce((sum, member) => sum + (member.paidAt ? member.sharePaise : 0), 0);
  return <details className="inset shared-split" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>Split with friends</summary>
    {open && <div className="split-body">
      <p className="muted">Divide the subscription cost, track who paid you, and send reminders for unpaid shares.</p>
      {error && <p className="error" role="alert">{error}</p>}
      {status && <p className="notice" role="status">{status}</p>}
      {!result && !error && <p role="status">Loading split…</p>}
      {result && !editing && <>
        <div className="actions">
          {canEdit && <button type="button" onClick={() => setEditing(true)}>{config ? "Edit split settings" : "Set up a split"}</button>}
          {config && <button type="button" disabled={busy || (!canEdit && !config.reminders)} onClick={() =>
            update("/reminders", "PATCH", { enabled: !config.reminders }, config.reminders ? "Reminders paused." : "Reminders enabled.")}>
            {config.reminders ? "Pause reminders" : "Enable reminders"}
          </button>}
        </div>
        {config && <p className="muted">{config.reminders ? "Email reminders enabled" : "Email reminders paused"}</p>}
      </>}
      {editing && <SplitSettings subscription={subscription} config={config} busy={busy} onClose={() => setEditing(false)}
        onSave={data => update("", "PUT", data, "Shared split saved.")} />}
      {cycle && <>
        <label className="split-cycle-select">Renewal
          <select value={cycle.renewalOn} onChange={event => setCycleDate(event.target.value)}>
            {result.cycles.map(item => <option key={item.renewalOn} value={item.renewalOn}>{dateLabel(item.renewalOn)}</option>)}
          </select>
        </label>
        <div className="split-totals" aria-label="Split totals">
          <div><span>Plan cost</span><strong>{currency(cycle.totalPaise)}</strong></div>
          <div><span>Your share</span><strong>{currency(cycle.ownerPaise)}</strong></div>
          <div><span>Collected</span><strong>{currency(collected)}</strong></div>
          <div><span>Still owed</span><strong>{currency(cycle.totalPaise - cycle.ownerPaise - collected)}</strong></div>
        </div>
        <p className="muted">Shares due {dateLabel(cycle.dueOn)}</p>
        <ul className="plain-list split-members">
          {cycle.members.map(member => <li key={member.email}>
            <div><strong>{member.name}</strong><small>{member.email}</small></div>
            <strong>{currency(member.sharePaise)}</strong>
            <span className={"pill " + (member.paidAt ? "paid" : member.reportedPaidAt ? "open" : "past_due")}>
              {member.paidAt ? "Paid" : member.reportedPaidAt ? "Payment reported" : "Unpaid"}</span>
            <button type="button" disabled={busy} aria-label={(member.paidAt ? "Mark unpaid for " : "Mark paid for ") + member.name}
              onClick={() => update("/cycles/" + cycle.renewalOn + "/payments", "PATCH",
                { email: member.email, paid: !member.paidAt }, member.paidAt ? "Marked unpaid." : "Payment recorded.")}>
              {member.paidAt ? "Mark unpaid" : "Mark paid"}</button>
          </li>)}
        </ul>
      </>}
    </div>}
  </details>;
}
