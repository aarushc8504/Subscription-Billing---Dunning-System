export default function PaymentRiskResult({ risk }) {
  if (!risk) return <p className="muted" role="status">Checking payment history…</p>;
  if (!risk.available) return <p className="muted">Prediction unavailable. {risk.reason}</p>;

  const probability = Math.round(risk.probability * 100) + "%";
  return <>
    {risk.environment === "sandbox" && <p className="muted">Based on Stripe sandbox outcomes for test payments.</p>}
    {risk.method === "early_estimate" ? <>
      <p><strong>{probability}</strong> early estimate <span className="pill medium">Low confidence</span></p>
      <p className="muted">{risk.history.failures} of {risk.history.invoices} verified first payment attempts failed. Later retries are excluded.</p>
      <small>Ledger uses a smoothed failure rate until payment history supports a validated model.</small>
    </> : <>
      <p><span className={"pill " + risk.risk}>{risk.risk}</span> <strong>{probability}</strong> estimated probability</p>
      {risk.factors.length > 0 && <ul className="plain-list">{risk.factors.map(factor =>
        <li key={factor.feature}>{factor.feature} {factor.direction} the estimate.</li>)}</ul>}
    </>}
  </>;
}
