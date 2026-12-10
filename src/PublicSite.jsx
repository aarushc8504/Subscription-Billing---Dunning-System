import { useEffect, useState } from "react";
import publicSite from "../shared/public-site.json";
import { formFields, request } from "./api";
import Footer from "./Footer";

function FeatureList() {
  return <section className="landing-details" aria-label="Ledger features">
    <div><h2>Subscriptions</h2><p>Track plans, prices, and renewal dates in one place.</p></div>
    <div><h2>Billing history</h2><p>Review invoices and recorded payment attempts.</p></div>
    <div><h2>Payment recovery</h2><p>See what failed, when retries are due, and which invoices recovered.</p></div>
  </section>;
}

function Home() {
  return <>
    <div className="landing-copy">
      <h1>Subscription billing, from invoice to recovery.</h1>
      <p>Manage subscriptions, generate invoices, and keep track of failed payments and scheduled retries.</p>
      <a href="/login" className="button primary">Open Ledger</a>
    </div>
    <FeatureList />
  </>;
}

function About() {
  return <>
    <p>We built Ledger as a college project to make recurring bills easier to manage. It brings upcoming renewals, invoices, and payment history into one workspace, so you can see what’s due, what’s paid, and what needs attention.</p>
    <p>Track subscriptions you already pay for and set renewal reminders. For subscriptions managed in Ledger, you can generate invoices and follow failed payments through scheduled retries and recovery.</p>
    <p>When verified payment history supports a prediction, Ledger shows the factors that raise or lower the estimated risk of the next payment failing.</p>
  </>;
}

function HowItWorks() {
  return <ol className="public-steps">
    <li>Add a subscription and set its plan and billing dates.</li>
    <li>Track the renewal or generate an invoice for a subscription managed in Ledger.</li>
    <li>Review payment attempts and scheduled retries in your billing history.</li>
  </ol>;
}

function Faqs() {
  return <div className="landing-faq">
    <details>
      <summary>Can Ledger pay for a subscription I already have?</summary>
      <p>For external subscriptions, Ledger tracks renewal dates and records the payments you report. You pay through the provider directly.</p>
    </details>
    <details>
      <summary>Do sandbox payments charge my card?</summary>
      <p>Stripe sandbox payments simulate charges, failures, and retries using test cards. No real money moves.</p>
    </details>
  </div>;
}

function Contact() {
  const [sending, setSending] = useState(false);
  const [feedback, setFeedback] = useState(null);

  async function submit(event) {
    event.preventDefault();
    if (sending) return;
    const form = event.currentTarget;
    const data = formFields(event);
    setSending(true);
    setFeedback(null);
    try {
      const result = await request("/contact", { method: "POST", data, anonymous: true });
      form.reset();
      setFeedback({ sent: true, message: result.message });
    } catch (error) {
      setFeedback({
        sent: false,
        message: error.status ? error.message : "We couldn’t send your message. Check your connection and try again."
      });
    } finally {
      setSending(false);
    }
  }

  return <>
    <p>Send the Ledger team a question or feedback.</p>
    <form className="contact-form panel" onSubmit={submit} aria-busy={sending}>
      <fieldset className="fields" disabled={sending}>
        <legend className="sr-only">Message details</legend>
        <div className="form-grid">
          <label>Name<input name="name" autoComplete="name" maxLength={80} required /></label>
          <label>Email<input name="email" autoComplete="email" type="email" maxLength={254} required /></label>
        </div>
        <label>Subject<input name="subject" maxLength={120} required /></label>
        <label>Message<textarea name="message" rows={6} maxLength={4000} required /></label>
        <button className="primary" type="submit">{sending ? "Sending…" : "Send message"}</button>
      </fieldset>
      <div role="status">{feedback?.sent && <p className="notice">{feedback.message}</p>}</div>
      {feedback && !feedback.sent && <p className="error" role="alert">{feedback.message}</p>}
    </form>
  </>;
}

function Privacy() {
  return <>
    <p>This policy explains how Ledger, a college billing project, handles information in its website and Android app.</p>
    <h2>Information Ledger uses</h2>
    <p>Ledger stores your name, email address, password hash, and any optional phone number you provide. It also keeps the subscription details, invoices, payment status, and shared bill records you create. If you use Contact Us, Ledger uses your name, email address, subject, and message to send your enquiry to the team.</p>
    <h2>How Ledger uses your information</h2>
    <p>Ledger uses this information to sign you in, manage your billing records, send verification codes and reminders, and reply to enquiries. Shared bill members can see the details of their own share when they sign in with the matching verified email address.</p>
    <h2>Google account access</h2>
    <p>Ledger uses the Gmail API to send messages from its designated sending account. Ledger users sign in with their Ledger account and an email verification code. Ledger does not connect to users’ Gmail inboxes or read their email.</p>
    <h2>Hosting and payments</h2>
    <p>Render hosts Ledger, and MongoDB stores account and billing records. If you open Stripe Checkout, Stripe handles the card entry on its payment page and sends Ledger a payment result. Ledger does not ask you to enter a full card number on its own site.</p>
    <h2>Questions and requests</h2>
    <p>To ask about your data, request a correction, or request account deletion, email <a href={`mailto:${publicSite.contactEmail}`}>{publicSite.contactEmail}</a>.</p>
  </>;
}

function Terms() {
  return <>
    <p>Ledger is a college project for tracking subscriptions, managing invoices, and following up on payments. These terms apply to the Ledger website and Android app.</p>
    <h2>Your account</h2>
    <p>Use an email address you control. Keep your password and verification codes private. Enter billing dates, prices, and payment records accurately.</p>
    <h2>Subscriptions and payments</h2>
    <p>For subscriptions you track, the provider handles payment, renewal, and cancellation. Ledger records the details you enter. Creating an invoice records an amount owed. When you use Stripe Checkout, review the amount and checkout details before confirming. Stripe sandbox payments are simulations and do not move real money.</p>
    <h2>Shared bills</h2>
    <p>Add someone to a shared bill only if you have their permission to use their email address for that purpose. Members can report a payment, and the bill owner can confirm it. A payment report does not transfer money through Ledger.</p>
    <h2>Reminders and reports</h2>
    <p>Reminders and payment risk reports help you track billing. Check important dates and payment status with your provider, especially if a reminder is delayed or missing.</p>
    <h2>Acceptable use</h2>
    <p>Use Ledger only for accounts and billing records you are allowed to manage. Do not use it to send spam, impersonate someone, or interfere with the service. Do not put card numbers, passwords, or verification codes in notes or contact messages.</p>
    <h2>Questions</h2>
    <p>For questions about these terms or your account, email <a href={`mailto:${publicSite.contactEmail}`}>{publicSite.contactEmail}</a> or visit <a href="/contact">Contact Us</a>.</p>
  </>;
}

const content = {
  "/": Home,
  "/about": About,
  "/features": FeatureList,
  "/how-it-works": HowItWorks,
  "/contact": Contact,
  "/faqs": Faqs,
  "/terms": Terms,
  "/privacy": Privacy
};

export default function PublicSite({ path }) {
  const pageTitle = publicSite.pages[path];
  const Page = content[path];
  const home = path === "/";

  useEffect(() => {
    document.title = home ? "Ledger | Subscription billing" : `${pageTitle} | Ledger`;
  }, [home, pageTitle]);

  return <>
    <header className="topbar" id="top" tabIndex={-1}>
      <a className="wordmark" href="/">Ledger</a>
      <a className="button" href="/login">Sign in</a>
    </header>
    <main className={home ? "wrap landing" : "wrap public-page"}>
      {!home && <h1>{pageTitle}</h1>}
      <Page />
    </main>
    <Footer path={path} />
  </>;
}
