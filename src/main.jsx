import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import Auth from "./Auth";
import Dashboard from "./Dashboard";
import Admin from "./Admin";
import Profile from "./Profile";
import Reports from "./Reports";
import PublicSite from "./PublicSite";
import publicSite from "../shared/public-site.json";
import { hasSession, request, setSession } from "./api";
import "./styles.css";

function App() {
  const path = window.location.pathname.replace(/\.html$/, "").replace(/\/$/, "") || "/";
  const publicPath = path === "/index" ? "/" : path;
  return Object.hasOwn(publicSite.pages, publicPath) ? <PublicSite path={publicPath} /> : <AccountApp path={path} />;
}

function AccountApp({ path }) {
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
    window.location.replace(path === "/reports" ? "/reports" : "/dashboard");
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
        <a aria-current={activePath === "/reports" ? "page" : undefined} href="/reports">AI Reports</a>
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
          : activePath === "/reports" ? <Reports /> : <Dashboard />}
    </main>
  </>;
}

createRoot(document.getElementById("root")).render(<StrictMode><App /></StrictMode>);
