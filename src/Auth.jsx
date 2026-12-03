import { useEffect, useState } from "react";
import { formFields, request } from "./api";

export default function Auth({ onSession }) {
  const [step, setStep] = useState("login");
  const [email, setEmail] = useState("");
  const [challengeId, setChallengeId] = useState();
  const [busy, setBusy] = useState(false);
  const [resendAt, setResendAt] = useState(0);
  const [clock, setClock] = useState(Date.now);
  const [message, setMessage] = useState("");
  const [isError, setIsError] = useState(false);
  const verifying = step === "otp" || step === "registerOtp";
  const remaining = Math.max(0, Math.ceil((resendAt - clock) / 1000));

  useEffect(() => {
    if (!verifying) return;
    const timer = setInterval(() => setClock(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [verifying]);

  function switchTo(next) {
    setMessage("");
    setStep(next);
  }

  function beginChallenge(id, seconds) {
    setChallengeId(id);
    setClock(Date.now());
    setResendAt(Date.now() + seconds * 1000);
    setStep(step === "register" ? "registerOtp" : "otp");
  }

  async function action(work) {
    setBusy(true);
    setMessage("");
    setIsError(false);
    try {
      await work();
    } catch (error) {
      if (error.body?.challengeId && !verifying) beginChallenge(error.body.challengeId, error.body.resendAfter ?? 60);
      setIsError(true);
      setMessage(error.message);
    } finally {
      setBusy(false);
    }
  }

  function submit(event) {
    event.preventDefault();
    const fields = formFields(event);
    const post = (path, data) => request("/auth/" + path, { method: "POST", data, anonymous: true });
    action(async () => {
      if (!verifying) {
        setEmail(fields.email);
        const result = await post(step, fields);
        beginChallenge(result.challengeId, result.resendAfter);
        setMessage("Enter the six-digit code from your email. It expires in five minutes.");
      } else {
        onSession(await post(step === "registerOtp" ? "register/verify" : "verify-otp", { challengeId, code: fields.code }));
      }
    });
  }

  function resend() {
    setClock(Date.now());
    setResendAt(Date.now() + 60000);
    action(async () => {
      const path = step === "registerOtp" ? "/auth/register/resend" : "/auth/resend-otp";
      await request(path, { method: "POST", data: { challengeId }, anonymous: true });
      setMessage("The new code was accepted for delivery.");
    });
  }

  const title = { login: "Sign in", register: "Create your account", otp: "Verify your email", registerOtp: "Verify your email" }[step];
  return <main className="auth-layout">
    <section className="panel auth-panel">
      <a className="wordmark" href="/">Ledger</a>
      <h1>{title}</h1>
      {verifying && email && <p className="muted">{email}</p>}
      <form key={step} onSubmit={submit} className="fields">
        {step === "register" && <label>Name<input name="name" required minLength={2} maxLength={80} autoComplete="name" /></label>}
        {!verifying ? <>
          <label>Email<input name="email" type="email" defaultValue={email} required maxLength={254} autoComplete="username"
            aria-describedby={step === "register" ? "signup-email-help" : undefined} />
            {step === "register" && <small id="signup-email-help">Use Gmail, Outlook, Yahoo, iCloud, Proton Mail, AOL, or your Chitkara or Sarasai address.</small>}</label>
          <label>Password<input name="password" type="password" minLength={step === "register" ? 8 : undefined}
            required autoComplete={step === "register" ? "new-password" : "current-password"} /></label>
          {step === "register" && <label>Confirm password<input name="confirmPassword" type="password" minLength={8} required autoComplete="new-password" /></label>}
        </> : <label>{step === "registerOtp" ? "Registration code" : "Sign-in code"}
          <input name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} required /></label>}
        <button disabled={busy} className="primary">{busy ? "Please wait…" :
          { login: "Continue", register: "Send verification code", otp: "Verify and sign in", registerOtp: "Verify and create account" }[step]}</button>
      </form>
      <p role="status" className={isError ? "error" : "muted"}>{message}</p>
      <div className="actions">
        {verifying && <button disabled={busy || remaining > 0} onClick={resend}>
          {remaining > 0 ? "Resend in " + remaining + "s" : "Resend code"}
        </button>}
        {step === "login" ? <button disabled={busy} onClick={() => switchTo("register")}>Create an account</button> :
          <button disabled={busy} onClick={() => switchTo(step === "registerOtp" ? "register" : "login")}>
            {step === "registerOtp" ? "Edit registration" : "Back to sign in"}</button>}
      </div>
    </section>
  </main>;
}
