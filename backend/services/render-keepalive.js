const cron = require("node-cron");

const minuteMs = 60_000;
const intervalMinutes = 14;

function startRenderKeepalive() {
  if (process.env.ENABLE_RENDER_SELF_PING !== "true" || process.env.IS_PULL_REQUEST === "true") return;

  const origin = URL.parse(process.env.RENDER_EXTERNAL_URL || "");
  if (origin?.protocol !== "https:" || !origin.hostname.endsWith(".onrender.com") ||
      origin.port || origin.username || origin.password) {
    console.warn("Render self-ping unavailable without a valid Render HTTPS URL.");
    return;
  }

  const endpoint = new URL("/api/health", origin);
  let nextMinute = Math.floor(Date.now() / minuteMs) + intervalMinutes;
  console.info("Render self-ping enabled (every 14 minutes).");

  cron.schedule("* * * * *", async ({ date }) => {
    const minute = Math.floor(date.getTime() / minuteMs);
    if (minute < nextMinute) return;
    nextMinute = minute + intervalMinutes;
    try {
      const response = await fetch(endpoint, {
        headers: { Accept: "application/json" },
        redirect: "error",
        signal: AbortSignal.timeout(10_000)
      });
      if (!response.ok) {
        await response.body?.cancel();
        console.warn("Render self-ping failed.", { status: response.status });
        return;
      }
      const health = await response.json();
      if (health.status === "OK" && health.database === "connected") console.info("Render self-ping succeeded.");
      else console.warn("Render self-ping returned an unhealthy response.");
    } catch (error) {
      console.warn("Render self-ping failed.", { type: error.name });
    }
  }, { noOverlap: true });
}

module.exports = { startRenderKeepalive };
