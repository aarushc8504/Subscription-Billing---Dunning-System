import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import Auth from "./Auth";
import Dashboard from "./Dashboard";
import Admin from "./Admin";
import Profile from "./Profile";
import Footer from "./Footer";
import { hasSession, request, setSession } from "./api";
import "./styles.css";

function Landing() {
  return <>
    <header className="topbar" id="top" tabIndex={-1}><a className="wordmark" href="/">Ledger</a><a className="button" href="/login">Sign in</a></header>
    <main className="wrap landing">
      <div className="landing-copy">
        <h1>Subscription billing, from invoice to recovery.</h1>
        <p>Manage subscriptions, generate invoices, and keep track of failed payments and scheduled retries.</p>
        <a href="/login" className="button primary">Open Ledger</a>
      </div>
      <section className="landing-details" id="features" aria-label="Ledger features" tabIndex={-1}>
        <div><h2>Subscriptions</h2><p>Track plans, prices, and renewal dates in one place.</p></div>
        <div><h2>Billing history</h2><p>Review invoices and recorded payment attempts.</p></div>
        <div><h2>Payment recovery</h2><p>See what failed, when retries are due, and which invoices recovered.</p></div>
      </section>
      <div className="landing-information">
        <section id="about" aria-labelledby="about-heading" tabIndex={-1}>
          <h2 id="about-heading">About us</h2>
          <p>We built Ledger as a college project to make recurring bills easier to manage. It brings upcoming renewals, invoices, and payment history into one workspace, so you can see what’s due, what’s paid, and what needs attention.</p>
          <p>Track subscriptions you already pay for and set renewal reminders. For subscriptions managed in Ledger, you can generate invoices and follow failed payments through scheduled retries and recovery.</p>
          <p>When verified payment history supports a prediction, Ledger shows the factors that raise or lower the estimated risk of the next payment failing.</p>
        </section>
        <section id="how-it-works" aria-labelledby="how-it-works-heading" tabIndex={-1}>
          <h2 id="how-it-works-heading">How it works</h2>
          <ol>
            <li>Add a subscription and set its plan and billing dates.</li>
            <li>Track the renewal or generate an invoice for a subscription managed in Ledger.</li>
            <li>Review payment attempts and scheduled retries in your billing history.</li>
          </ol>
        </section>
        <section className="landing-faq" id="faqs" aria-labelledby="faqs-heading" tabIndex={-1}>
          <h2 id="faqs-heading">FAQs</h2>
          <details>
            <summary>Can Ledger pay for a subscription I already have?</summary>
            <p>For external subscriptions, Ledger tracks renewal dates and records the payments you report. You pay through the provider directly.</p>
          </details>
          <details>
            <summary>Do sandbox payments charge my card?</summary>
            <p>Stripe sandbox payments simulate charges, failures, and retries using test cards. No real money moves.</p>
          </details>
        </section>
      </div>
    </main>
    <Footer />
  </>;
}

function App() {
  const path = window.location.pathname.replace(/\.html$/, "").replace(/\/$/, "") || "/";
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(hasSession);
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const [loggingOut, setLoggingOut] = useState(false);

  useEffect(() => {
    const expired = () => setUser(null);
    window.addEventListener("ledger-session-expired", expired);
    return () => window.removeEventListener("ledger-session-expired", expired);
  }, []);

  useEffect(() => {
    if (!hasSession()) {
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    setLoading(true);
    setError("");
    request("/auth/session", { signal: controller.signal })
      .then(result => setUser(result.user))
      .catch(err => {
        if (err.name !== "AbortError" && err.status !== 401) setError(err.message);
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [revision]);

  function loggedIn(result) {
    setSession(result.token);
    window.location.replace("/dashboard");
  }

  async function logout() {
    setLoggingOut(true);
    setError("");
    try {
      await request("/auth/logout", { method: "POST" });
      setSession(null);
      window.location.replace("/login");
    } catch (err) {
      if (err.status !== 401) setError(err.message);
    } finally {
      setLoggingOut(false);
    }
  }

  if (path === "/" || path === "/index") return <Landing />;
  if (loading) return <main className="wrap"><p role="status">Checking your session…</p></main>;
  if (!user && error) return <main className="wrap"><p role="alert">{error}</p>
    <button onClick={() => setRevision(value => value + 1)}>Retry</button></main>;
  if (!user) return <Auth onSession={loggedIn} />;
  const activePath = path === "/login" ? "/dashboard" : path;

  return <>
    <header className="topbar">
      <a className="wordmark" href="/dashboard">Ledger</a>
      <nav aria-label="Account navigation">
        <a aria-current={activePath === "/dashboard" ? "page" : undefined} href="/dashboard">Dashboard</a>
        <a aria-current={activePath === "/profile" ? "page" : undefined} href="/profile">Profile</a>
        {user.role === "admin" && <a aria-current={activePath === "/admin" ? "page" : undefined} href="/admin">Admin</a>}
        <button disabled={loggingOut} onClick={logout}>{loggingOut ? "Signing out…" : "Sign out"}</button>
      </nav>
    </header>
    <main className="wrap">
      {error && <p className="error" role="alert">{error}</p>}
      {activePath === "/profile" ? <Profile user={user} onUpdate={setUser} /> :
        activePath === "/admin" ? user.role === "admin" ? <Admin currentUser={user} onUpdate={setUser} /> :
          <section className="panel"><h1>Administrator access required</h1><a href="/dashboard">Back to dashboard</a></section>
          : <Dashboard />}
    </main>
  </>;
}

createRoot(document.getElementById("root")).render(<StrictMode><App /></StrictMode>);
