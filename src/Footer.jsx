import "./footer.css";
import publicSite from "../shared/public-site.json";

const repository = "https://github.com/aarushc8504/Subscription-Billing---Dunning-System";
const supportEmail = publicSite.contactEmail;
const linkedIn = "https://www.linkedin.com/in/aarush-bansal-a60547321/";

const navigation = Object.entries(publicSite.pages)
  .filter(([href]) => !["/faqs", "/terms", "/privacy"].includes(href))
  .map(([href, label]) => [label, href]);

const resources = [
  ["Documentation", `${repository}/blob/main/README.md`],
  ["User Guide", `${repository}/blob/main/README.md#billing-tools`],
  ["FAQs", "/faqs"],
  [publicSite.pages["/terms"], "/terms"],
  [publicSite.pages["/privacy"], "/privacy"],
  ["Help & Support", `${repository}/issues`],
  ["GitHub Repository", repository]
];

function FooterLinks({ id, title, links, path }) {
  return <nav aria-labelledby={id}>
    <h2 className="site-footer-label" id={id}>{title}</h2>
    <ul>
      {links.map(([label, href]) => <li key={label}><a href={href} aria-current={href === path ? "page" : undefined}>{label}</a></li>)}
    </ul>
  </nav>;
}

function FooterIcon({ name }) {
  return <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
    {name === "ledger" && <>
      <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2Z" />
      <path d="M8 7h8M8 11h6" />
    </>}
    {name === "github" && <path d="M9 19c-4.3 1.3-4.3-2.2-6-2.7M15 22v-3.4a3 3 0 0 0-.8-2.4c2.7-.3 5.6-1.3 5.6-6a4.7 4.7 0 0 0-1.3-3.3 4.4 4.4 0 0 0-.1-3.3s-1-.3-3.5 1.3a13 13 0 0 0-6.4 0C6 3.3 5 3.6 5 3.6a4.4 4.4 0 0 0-.1 3.3 4.7 4.7 0 0 0-1.3 3.4c0 4.7 2.9 5.7 5.6 6a3 3 0 0 0-.8 2.3V22" />}
    {name === "linkedin" && <>
      <path d="M14 9a5 5 0 0 1 5 5v6h-3v-6a2 2 0 0 0-4 0v6H9v-6a5 5 0 0 1 5-5Z" />
      <path d="M3 9h3v11H3z" /><circle cx="4.5" cy="4.5" r="1.5" />
    </>}
    {name === "up" && <path d="M12 19V5m-7 7 7-7 7 7" />}
  </svg>;
}

export default function Footer({ path }) {
  return <footer className="site-footer">
    <div className="wrap site-footer-inner">
      <div className="site-footer-grid">
        <div className="site-footer-brand">
          <a className="wordmark site-footer-wordmark" href="/">
            <span className="site-footer-mark"><FooterIcon name="ledger" /></span>
            Ledger
          </a>
          <p>Manage subscriptions, track invoices, and recover failed payments from one billing workspace.</p>
          <p className="site-footer-tagline">Know what’s due and what needs attention.</p>
        </div>
        <FooterLinks id="footer-navigation" title="Quick navigation" links={navigation} path={path} />
        <FooterLinks id="footer-resources" title="Resources" links={resources} path={path} />
        <section className="site-footer-contact" id="contact" aria-labelledby="footer-contact" tabIndex={-1}>
          <h2 className="site-footer-label" id="footer-contact">Contact us</h2>
          <a className="site-footer-email" href={`mailto:${supportEmail}`}>{supportEmail}</a>
          <div className="site-footer-social">
            <a className="site-footer-action" href={repository} aria-label="Ledger on GitHub">
              <FooterIcon name="github" />
            </a>
            <a className="site-footer-action" href={linkedIn} aria-label="Aarush Bansal on LinkedIn">
              <FooterIcon name="linkedin" />
            </a>
          </div>
        </section>
      </div>
      <div className="site-footer-bottom">
        <div>
          <p>© 2026 Ledger. All rights reserved.</p>
          <p>Developed with dedication by the Ledger team.</p>
        </div>
        <a className="site-footer-action site-footer-top" href="#top">
          Back to top <FooterIcon name="up" />
        </a>
      </div>
    </div>
  </footer>;
}
