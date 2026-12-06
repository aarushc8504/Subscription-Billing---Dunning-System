import { useEffect, useState } from "react";
import { currency, dateLabel, request } from "./api";

const status = {
  unpaid: { text: "Unpaid", className: "past_due" },
  reported: { text: "Awaiting confirmation", className: "open" },
  paid: { text: "Paid", className: "paid" }
};

export default function IncomingShares() {
  const [result, setResult] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    request("/shared-splits/incoming", { signal: controller.signal })
      .then(setResult)
      .catch(err => { if (!controller.signal.aborted) setError(err.message); });
    return () => controller.abort();
  }, [revision]);

  async function reportPayment(share) {
    setBusy(share.id);
    setError("");
    try {
      await request("/shared-splits/incoming/report-payment", { method: "POST", data: { id: share.id } });
      setResult(previous => ({
        ...previous, shares: previous.shares.map(item => item.id === share.id ? { ...item, status: "reported" } : item)
      }));
      setRevision(value => value + 1);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy("");
    }
  }

  return <section className="panel">
    <div className="page-heading">
      <div><h2>Shared with me</h2><p className="muted">Bills shared with your Ledger email address.</p></div>
      <button disabled={Boolean(busy)} onClick={() => { setError(""); setRevision(value => value + 1); }}>Refresh shared bills</button>
    </div>
    {error && <p className="error" role="alert">{error}</p>}
    {!result && !error && <p role="status">Loading shared bills…</p>}
    {result && !result.shares.length && !result.waiting.length && <p className="empty">No bills have been shared with you yet.</p>}
    {result?.waiting.map(item => <article key={item.id} className="inset">
      <h3>{item.subscriptionName}</h3>
      <p className="muted">Shared by {item.ownerName}. Your share will appear when the bill is ready.</p>
    </article>)}
    {result?.shares.map(item => <article className="inset" key={item.id}>
      <div className="page-heading">
        <div><h3>{item.subscriptionName}</h3><p className="muted">Shared by {item.ownerName}</p></div>
        <span className={"pill " + status[item.status].className}>{status[item.status].text}</span>
      </div>
      <p><strong>{currency(item.sharePaise)}</strong> · Due {dateLabel(item.dueOn)}</p>
      <p>Billing period {dateLabel(item.startsOn)} – {dateLabel(item.endsOn)}</p>
      {item.paymentNote && <p style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{item.paymentNote}</p>}
      {item.status === "unpaid" && <button disabled={Boolean(busy)} onClick={() => reportPayment(item)}>
        {busy === item.id ? "Reporting…" : "I paid"}
      </button>}
      {item.status === "reported" && <p className="muted" role="status">Waiting for {item.ownerName} to confirm your payment.</p>}
    </article>)}
  </section>;
}
