import { useState } from "react";
import { parseReceipt } from "./receipt-parser.mjs";

const maxTextLength = 40000;

export default function ReceiptImport({ provider, onImport }) {
  const [text, setText] = useState("");
  const [reading, setReading] = useState(false);
  const [error, setError] = useState("");

  function importText(contents) {
    setError("");
    if (!contents.trim()) {
      setError("No readable receipt text found. Paste the billing details or choose a PDF with selectable text.");
      return;
    }
    if (contents.length > maxTextLength) {
      setError("The receipt text is too long. Paste just the billing section.");
      return;
    }
    const fields = parseReceipt(contents, provider);
    if (!fields.provider) {
      setError("Include the service name in the receipt or select its shortcut above.");
      return;
    }
    if (!fields.price && !fields.billingInterval && !fields.currentPeriodStart && !fields.nextBillingDate) {
      setError("No recognizable billing details found. Paste the section containing the billing interval, amount, or dates.");
      return;
    }
    onImport(fields);
  }

  async function importFile(event) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setError("");
    if (file.size > 5 * 1024 * 1024) {
      setError("Choose a receipt file up to 5 MB.");
      return;
    }
    setReading(true);
    try {
      if (file.name.toLowerCase().endsWith(".pdf")) {
        const { readPdfReceipt } = await import("./receipt-pdf");
        importText(await readPdfReceipt(file));
      } else if (file.name.toLowerCase().endsWith(".txt")) {
        importText(await file.text());
      } else {
        setError("Choose a PDF or .txt file.");
      }
    } catch (error) {
      setError(error.message === "Choose a receipt PDF with ten pages or fewer." ? error.message :
        "Could not read this file. Try copying and pasting the billing details.");
    } finally {
      setReading(false);
    }
  }

  return <section className="inset fields" aria-label="Receipt import">
    <label>Receipt text<textarea rows={4} maxLength={maxTextLength}
      value={text} onChange={event => setText(event.target.value)} /></label>
    <button type="button" disabled={reading || !text.trim()} onClick={() => importText(text)}>Fill from receipt text</button>
    <label>Or select a receipt PDF or text file
      <input type="file" accept=".pdf,.txt,application/pdf,text/plain" disabled={reading} onChange={importFile} />
    </label>
    {reading && <p role="status">Reading receipt…</p>}
    {error && <p className="error" role="alert">{error}</p>}
  </section>;
}
