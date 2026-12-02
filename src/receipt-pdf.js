import { getDocument, GlobalWorkerOptions } from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";

GlobalWorkerOptions.workerSrc = workerUrl;

export async function readPdfReceipt(file) {
  const loading = getDocument({ data: await file.arrayBuffer(), isEvalSupported: false, enableXfa: false });
  try {
    const document = await loading.promise;
    if (document.numPages > 10) throw new Error("Choose a receipt PDF with ten pages or fewer.");
    const pages = [];
    for (let number = 1; number <= document.numPages; number += 1) {
      const page = await document.getPage(number);
      const content = await page.getTextContent();
      pages.push(content.items.map(item => (item.str || "") + (item.hasEOL ? "\n" : item.str ? " " : "")).join(""));
    }
    return pages.join("\n");
  } finally {
    await loading.destroy();
  }
}
