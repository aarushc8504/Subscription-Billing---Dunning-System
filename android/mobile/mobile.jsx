import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import Auth from "../../src/Auth";
import Admin from "../../src/Admin";
import Dashboard from "../../src/Dashboard";
import Profile from "../../src/Profile";
import Reports from "../../src/Reports";
import { currency, dateLabel, hasSession, request, setSession } from "../../src/api";
import "../../src/styles.css";
import "./mobile.css";

const tabs = [
  { label: "Home", icon: "M3 10l9-7 9 7v10h-6v-6H9v6H3z" },
  { label: "Subscriptions", icon: "M4 4h16v5H4z M4 12h16v8H4z" },
  { label: "Reports", icon: "M4 20h16 M6 16v-4 M12 16V5 M18 16V9" },
  { label: "Account", icon: "M16 7a4 4 0 1 0-8 0 4 4 0 0 0 8 0z M4 21v-2a8 8 0 0 1 16 0v2" }
];
const adminTab = { label: "Admin", icon: "M12 3l8 3v5c0 5-4 8-8 10-4-2-8-5-8-10V6z M9 12l2 2 4-4" };

function SubscriptionRow({ item, onOpen }) {
  return <button className="phone-row" onClick={() => onOpen(item.id)}>
    <span className="phone-initial" aria-hidden="true">{item.name.slice(0, 1).toUpperCase()}</span>
    <span className="phone-row-name"><strong>{item.name}</strong>
      <small>{item.status === "canceled" ? "Canceled" : "Renews " + dateLabel(item.nextBillingDate)}</small></span>
    <span className="phone-row-price"><strong>{currency(item.priceInPaise)}</strong>
      <small>per {item.billingInterval === "year" ? "year" : "month"}</small></span>
    <span aria-hidden="true">›</span>
  </button>;
}

function MobileApp() {
  const [user, setUser] = useState(null);
  const [starting, setStarting] = useState(hasSession);
  const [tab, setTab] = useState("Home");
  const [active, setActive] = useState("");
  const [creating, setCreating] = useState(false);
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const isAdmin = user?.role === "admin";

  async function restore() {
    setStarting(true);
    setError("");
    try {
      setUser((await request("/auth/session")).user);
    } catch (err) {
      if (err.status !== 401) setError(err.message);
    } finally {
      setStarting(false);
    }
  }

  async function refresh() {
    const [subscriptions, analytics] = await Promise.all([request("/subscriptions"), request("/analytics")]);
    setData({ subscriptions: subscriptions.subscriptions, analytics });
  }

  useEffect(() => {
    const expire = () => { setUser(null); setData(null); setActive(""); setTab("Home"); };
    window.addEventListener("ledger-session-expired", expire);
    if (hasSession()) restore();
    return () => window.removeEventListener("ledger-session-expired", expire);
  }, []);

  useEffect(() => {
    if (user) refresh().catch(err => { if (err.status !== 401) setError(err.message); });
  }, [user]);

  useEffect(() => { window.scrollTo(0, 0); }, [tab, active]);

  useEffect(() => {
    if (starting) return;
    const launch = document.getElementById("launch");
    if (!launch) return;
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const elapsed = performance.now();
    const wait = reducedMotion ? 0 : Math.max(0, 820 - elapsed);
    const fade = setTimeout(() => launch.classList.add("phone-launch-exit"), wait);
    const remove = setTimeout(() => launch.remove(), wait + (reducedMotion ? 0 : 230));
    return () => { clearTimeout(fade); clearTimeout(remove); };
  }, [starting]);

  async function action(work, update = true) {
    setBusy(true);
    setError("");
    try {
      await work();
      if (update) await refresh();
    } catch (err) {
      if (err.status !== 401) setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  function navigate(next) {
    setActive("");
    setCreating(false);
    setTab(next);
  }

  function openBilling(id = "", add = false) {
    setActive(id);
    setCreating(add);
    setTab("Subscriptions");
  }

  if (starting) return <main className="phone-state" role="status">Opening Ledger…</main>;
  if (!user && error) return <main className="phone-state"><p role="alert">{error}</p><button onClick={restore}>Try again</button></main>;
  if (!user) return <Auth onSession={result => {
    setSession(result.token);
    setError("");
    setUser(result.user);
  }} />;

  const upcoming = (data?.subscriptions || [])
    .filter(item => item.status !== "canceled" && item.billingMode !== "demo" && item.nextBillingDate)
    .sort((a, b) => a.nextBillingDate.localeCompare(b.nextBillingDate)).slice(0, 4);

  return <div className="phone-shell" onClick={event => {
    const link = event.target.closest?.("a[href^='/dashboard?subscription=']");
    if (!link) return;
    event.preventDefault();
    openBilling(new URL(link.href).searchParams.get("subscription") || "");
  }}>
    <header className="phone-header">
      <strong>Ledger<span>.</span></strong>
      {tab === "Home" && <button aria-label="Refresh billing" disabled={busy} onClick={() => action(async () => {}, true)}>↻</button>}
    </header>
    <main key={tab + ":" + active + ":" + creating} className="phone-content">
      {error && <p className="error" role="alert">{error}</p>}
      {!data && tab === "Home" && !error && <p role="status">Loading billing…</p>}
      {tab === "Home" ? <>
        <div className="phone-heading"><h1>Overview</h1></div>
        {data && <><div className="phone-balance"><span>Active monthly billing</span><strong>{currency(data.analytics.monthlyTotalPaise)}</strong></div>
          <div className="phone-quick-actions">
            <button className="primary" onClick={() => openBilling("", true)}>＋ Add subscription</button>
            <button onClick={() => navigate("Subscriptions")}>Manage billing</button>
          </div>
          <h2>Upcoming renewals</h2>
          {upcoming.length ? upcoming.map(item => <SubscriptionRow key={item.id} item={item} onOpen={openBilling} />) :
            <p className="phone-empty">No upcoming renewals.</p>}</>}
      </> : tab === "Subscriptions" ?
        <div className="phone-billing"><Dashboard mobile initialSubscription={active} startCreating={creating}
          onBillingChange={() => refresh().catch(() => {})} /></div>
      : tab === "Reports" ? <Reports onPrint={() => window.location.assign("/__ledger_android__/print")} /> : tab === "Admin" && isAdmin ?
        <div className="phone-admin"><Admin currentUser={user} onUpdate={setUser} /></div> : <>
        <Profile user={user} onUpdate={setUser} />
        <button className="phone-signout" disabled={busy} onClick={() => action(async () => {
          await request("/auth/logout", { method: "POST" });
          setSession(null);
          setData(null);
          setUser(null);
          navigate("Home");
        }, false)}>Sign out</button>
      </>}
    </main>
    <nav className={isAdmin ? "phone-tabs phone-tabs-admin" : "phone-tabs"} aria-label="Main navigation">
      {(isAdmin ? [...tabs.slice(0, -1), adminTab, tabs.at(-1)] : tabs).map(item => <button key={item.label} aria-current={tab === item.label ? "page" : undefined} onClick={() => navigate(item.label)}>
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" strokeLinecap="round"><path d={item.icon} /></svg>
        {item.label}
      </button>)}
    </nav>
  </div>;
}

createRoot(document.getElementById("root")).render(<MobileApp />);
