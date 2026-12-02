const providerNames = {
  netflix: /\bnetflix\b/i,
  "prime-video": /\b(?:prime video|amazon prime)\b/i,
  "youtube-premium": /\byou\s*tube premium\b/i,
  spotify: /\bspotify\b/i,
  jiohotstar: /\b(?:jio\s*hotstar|hotstar)\b/i,
  sonyliv: /\bsony\s*liv\b/i,
  zee5: /\bzee\s*5\b/i,
  crunchyroll: /\bcrunchyroll\b/i,
  "apple-music": /\bapple music\b/i,
  "apple-tv": /\bapple tv\s*(?:\+|plus\b)/i,
  "google-one": /\bgoogle one\b/i,
  "microsoft-365": /\b(?:microsoft|office)\s*365\b/i,
  canva: /\bcanva\b/i,
  adobe: /\b(?:adobe|creative cloud)\b/i
};

const monthNames = "january february march april may june july august september october november december".split(" ");
const monthToken = monthNames.map(name => "(?:" + name + "|" + name.slice(0, 3) + ")").join("|");
const dates = new RegExp(
  "\\b(?:\\d{4}-\\d{2}-\\d{2}|\\d{1,2}[/-]\\d{1,2}[/-](?:\\d{4}|\\d{2})|\\d{1,2}\\s+(?:" +
  monthToken + ")\\s+\\d{4}|(?:" + monthToken + ")\\s+\\d{1,2},?\\s+\\d{4})\\b", "gi"
);

function dateValue(token) {
  const parts = token.toLowerCase().split(/[ /,\-]+/);
  const firstMonth = monthNames.findIndex(name => name.startsWith(parts[0]));
  const secondMonth = monthNames.findIndex(name => name.startsWith(parts[1]));
  const [receiptYear, month, day] = firstMonth >= 0 ? [Number(parts[2]), firstMonth + 1, Number(parts[1])] :
    secondMonth >= 0 ? [Number(parts[2]), secondMonth + 1, Number(parts[0])] :
      parts[0].length === 4 ? parts.map(Number) : parts.map(Number).reverse();
  const year = receiptYear < 100 ? 2000 + receiptYear : receiptYear;
  if (year < 2000 || year > 2099) return "";
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return "";
  return date.toISOString().slice(0, 10);
}

function receiptLines(text) {
  const lines = [];
  let columns;
  for (const raw of text.replace(/\r\n?/g, "\n").split("\n")) {
    const line = raw.replace(/\s+/g, " ").trim();
    if (!line.startsWith("|")) {
      columns = undefined;
      if (line) lines.push(line);
      continue;
    }
    const cells = line.slice(1).replace(/\|$/, "").split("|").map(cell => cell.trim().replace(/^\*\*(.*?)\*\*$/, "$1"));
    if (cells.every(cell => /^:?-+:?$/.test(cell))) continue;
    const headings = cells.map(cell => cell.toLowerCase());
    const servicePeriod = headings.indexOf("service period");
    const total = headings.indexOf("total");
    if (servicePeriod >= 0 && total >= 0) {
      columns = { count: cells.length, servicePeriod, total };
    } else if (cells.length === 2 && headings[0] === "total") {
      lines.push("Total: " + cells[1]);
    } else if (cells.length === columns?.count) {
      lines.push("Service period: " + cells[columns.servicePeriod], "Total: " + cells[columns.total]);
    }
  }
  return lines;
}

function valuesAfterLabel(lines, label) {
  return lines.flatMap((line, index) => {
    const match = label.exec(line);
    if (!match) return [];
    const value = line.slice(match[0].length).trim();
    return [value || lines[index + 1] || ""];
  });
}

function uniqueValue(values) {
  const valuesFound = [...new Set(values.filter(Boolean))];
  return valuesFound.length === 1 ? valuesFound[0] : "";
}

function datesIn(text) {
  return Array.from(text.matchAll(dates), match => dateValue(match[0]));
}

function spansOneMonth([start, end]) {
  const [year, month, day] = start.split("-").map(Number);
  const daysInNextMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const anniversary = Date.UTC(year, month, Math.min(day, daysInNextMonth));
  const endDate = Date.parse(end);
  return endDate === anniversary || endDate === anniversary - 86400000;
}

function rupeeAmount(text) {
  const amount = "\\d{1,3}(?:,\\d{2})*,\\d{3}|\\d+";
  const number = "((?:" + amount + ")(?:\\.\\d{1,2})?)";
  const prefix = new RegExp("(?:₹|\\bINR\\b|\\bRs\\.?)\\s*" + number + "(?![\\d.,])", "gi");
  const suffix = new RegExp("\\b" + number + "\\s*(?:INR|Rs\\.?)\\b", "gi");
  const matches = [...text.matchAll(prefix), ...text.matchAll(suffix)];
  return uniqueValue(matches.map(match => match[1].replaceAll(",", "")));
}

export function parseReceipt(text, selectedProvider = "") {
  const lines = receiptLines(text);
  const detected = Object.keys(providerNames).filter(key => providerNames[key].test(text));
  const provider = detected.length === 1 ? detected[0] :
    (Object.hasOwn(providerNames, selectedProvider) ? selectedProvider : "");
  const planName = uniqueValue(valuesAfterLabel(lines, /^(?:subscription plan|membership plan|plan name|plan)(?:\s*[:–—-]\s*|$)/i)
    .filter(value => /^[\p{L}\d][\p{L}\d ()+&./-]{0,79}$/u.test(value)));
  const interval = uniqueValue(valuesAfterLabel(lines, /^(?:billing interval|billing frequency|billing cycle)(?:\s*[:–—-]\s*|$)/i));
  const cadence = interval || planName;
  const annual = /\b(?:annual(?:ly)?|yearly|1\s+year)\b/i.test(cadence) ||
    (!interval && lines.some(line => /^annual (?:price|charge)\b/i.test(line)));
  const monthly = /\b(?:monthly|1\s+month)\b/i.test(cadence) ||
    (!interval && lines.some(line => /^monthly (?:price|charge)\b/i.test(line)));
  const recurring = valuesAfterLabel(lines, /^(?:monthly (?:price|charge)|annual (?:price|charge)|renewal amount|subscription (?:price|amount))(?:\s*[:–—-]\s*|\s+(?=₹|INR\b|Rs\.?\b)|$)/i);
  const total = valuesAfterLabel(lines, /^(?:total paid|total charged|amount paid|grand total|total)(?:\s*[:–—-]\s*|\s+(?=₹|INR\b|Rs\.?\b)|$)/i);
  const price = uniqueValue((recurring.length ? recurring : total).map(rupeeAmount));
  const period = valuesAfterLabel(lines, /^(?:billing|service) period(?:\s*[:–—-]\s*|$)/i).flatMap(value => {
    const range = datesIn(value);
    return range.length === 2 && range[0] && range[1] && range[0] < range[1] ? [range] : [];
  });
  const monthlyNetflixPeriod = provider === "netflix" && period.length > 0 && period.every(spansOneMonth);
  const billingInterval = annual === monthly ? (!annual && monthlyNetflixPeriod ? "month" : "") : annual ? "year" : "month";
  const currentPeriodStart = uniqueValue([
    ...valuesAfterLabel(lines, /^(?:billing period start(?:s)?(?: date)?|service period start)(?:\s*[:–—-]\s*|$)/i)
      .flatMap(datesIn),
    ...period.map(([start]) => start)
  ]);
  const nextBillingDate = uniqueValue(valuesAfterLabel(lines,
    /^(?:next billing date|next payment date|next charge date|renewal date|renews on|next bill on)(?:\s*[:–—-]\s*|\s+(?=\d|[A-Za-z]{3}\b)|$)/i
  ).flatMap(datesIn));
  return { provider, planName, price, billingInterval, currentPeriodStart, nextBillingDate };
}
