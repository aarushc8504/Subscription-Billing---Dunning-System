const BillingSettings = require("../models/BillingSettings");

const defaultRetryDays = [1, 3, 5, 7];

function validateRetryDays(days) {
  return Array.isArray(days) && days.length >= 1 && days.length <= 10 &&
    days.every((day, index) => Number.isInteger(day) && day >= 1 && day <= 90 &&
      (index === 0 || day > days[index - 1]));
}

async function getRetryDays(session) {
  const settings = await BillingSettings.findById("global").session(session || null).lean();
  return validateRetryDays(settings?.retryDays) ? settings.retryDays : defaultRetryDays;
}

function retryDate(firstFailure, days, completed) {
  if (completed >= days.length) return null;
  return new Date(new Date(firstFailure).getTime() + days[completed] * 86400000);
}

module.exports = { defaultRetryDays, validateRetryDays, getRetryDays, retryDate };
