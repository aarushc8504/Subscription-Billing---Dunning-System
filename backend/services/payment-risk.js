const mongoose = require("mongoose");
const Payment = require("../models/Payment");

const featureNames = ["Invoice amount", "Prior failure rate", "Consecutive prior failures"];
const minimumHistory = 3;
const sigmoid = value => 1 / (1 + Math.exp(-value));
const dot = (left, right) => left.reduce((sum, value, index) => sum + value * right[index], 0);

function features(amount, history) {
  return [Math.log1p(amount / 100), history.failures / history.total, Math.log1p(history.streak)];
}

function prepareExamples(rows, subscription) {
  const valid = rows.filter(row => typeof row.invoice === "string" && row.invoice &&
    typeof row.subscription === "string" && row.subscription &&
    row.occurredAt instanceof Date && Number.isFinite(+row.occurredAt) &&
    Number.isSafeInteger(row.amountInPaise) && row.amountInPaise > 0 &&
    ["failed", "succeeded"].includes(row.status));
  valid.sort((a, b) => a.occurredAt - b.occurredAt || a.invoice.localeCompare(b.invoice) ||
    Number(b.status === "failed") - Number(a.status === "failed"));
  const histories = new Map();
  const seen = new Set();
  const examples = [];
  for (let index = 0; index < valid.length;) {
    const time = +valid[index].occurredAt;
    const batch = [];
    while (index < valid.length && +valid[index].occurredAt === time) {
      const row = valid[index++];
      if (seen.has(row.invoice)) continue;
      seen.add(row.invoice);
      if (!histories.has(row.subscription)) histories.set(row.subscription, { total: 0, failures: 0, streak: 0 });
      const history = histories.get(row.subscription);
      const label = Number(row.status === "failed");
      if (history.total >= minimumHistory) examples.push({ x: features(row.amountInPaise, history), label, time });
      batch.push({ history, label });
    }
    for (const { history, label } of batch) {
      history.total += 1;
      history.failures += label;
      history.streak = label ? history.streak + 1 : 0;
    }
  }
  return { examples, history: histories.get(subscription) };
}

function logLoss(predictions, examples) {
  return predictions.reduce((sum, probability, index) => {
    const p = Math.min(1 - 1e-9, Math.max(1e-9, probability));
    return sum - Math.log(examples[index].label ? p : 1 - p);
  }, 0) / examples.length;
}

function fit(examples) {
  if (examples.length < 32) return null;
  const boundary = examples[Math.floor(examples.length * 0.75)].time;
  const training = examples.filter(example => example.time < boundary);
  const testing = examples.filter(example => example.time >= boundary);
  const positives = rows => rows.reduce((sum, row) => sum + row.label, 0);
  const count = positives(training);
  const testCount = positives(testing);
  if (Math.min(count, training.length - count) < 5 || Math.min(testCount, testing.length - testCount) < 2) return null;
  const means = featureNames.map((_, i) => training.reduce((sum, row) => sum + row.x[i], 0) / training.length);
  const scales = means.map((mean, i) => Math.sqrt(training.reduce((sum, row) =>
    sum + (row.x[i] - mean) ** 2, 0) / training.length) || 1);
  const vector = x => [1, ...x.map((value, i) => Math.max(-5, Math.min(5, (value - means[i]) / scales[i])))];
  const matrix = training.map(row => ({ x: vector(row.x), label: row.label }));
  let weights = [0, 0, 0, 0];
  for (let step = 0; step < 300; step += 1) {
    const gradient = [0, 0, 0, 0];
    for (const row of matrix) {
      const error = sigmoid(dot(weights, row.x)) - row.label;
      row.x.forEach((value, i) => { gradient[i] += error * value; });
    }
    weights = weights.map((weight, i) => weight - 0.1 *
      (gradient[i] / matrix.length + (i === 0 ? 0 : 0.02 * weight)));
  }
  const accuracyLoss = logLoss(testing.map(row => sigmoid(dot(weights, vector(row.x)))), testing);
  const baselineLoss = logLoss(testing.map(() => count / training.length), testing);
  return { weights, vector, accuracyLoss, baselineLoss, trainingCount: training.length, testCount: testing.length };
}

function predictRisk(rows, subscription, amount, environment) {
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    return { available: false, reason: "The next payment amount is invalid.", environment };
  }
  const { examples, history } = prepareExamples(rows, subscription);
  if (!history) return { available: false, reason: "There is no verified first-attempt payment history for this subscription.", environment };
  const model = history.total >= minimumHistory && fit(examples);
  if (!model || model.accuracyLoss >= model.baselineLoss) {
    // A uniform Beta(1, 1) prior avoids treating one outcome as certainty.
    return {
      available: true, method: "early_estimate", environment,
      probability: (history.failures + 1) / (history.total + 2),
      history: { invoices: history.total, failures: history.failures }
    };
  }
  const vector = model.vector(features(amount, history));
  const probability = sigmoid(dot(model.weights, vector));
  const factors = featureNames.map((feature, index) => {
    const impact = model.weights[index + 1] * vector[index + 1];
    return { feature, direction: impact >= 0 ? "raises" : "lowers", contribution: impact };
  }).filter(factor => Math.abs(factor.contribution) > 0.001)
    .sort((a, b) => Math.abs(b.contribution) - Math.abs(a.contribution));
  return {
    available: true, probability, risk: probability >= 0.65 ? "high" : probability >= 0.35 ? "medium" : "low",
    environment, factors,
    evaluation: { trainingCount: model.trainingCount, testCount: model.testCount,
      logLoss: model.accuracyLoss, baselineLogLoss: model.baselineLoss }
  };
}

async function paymentRisk(subscription, selectedEnvironment) {
  const filter = {
    user: subscription.user, provider: "stripe", attemptKind: "checkout",
    occurredAt: { $lte: new Date() }
  };
  const environment = selectedEnvironment ||
    (await Payment.exists({ ...filter, environment: "live" }) ? "live" : "sandbox");
  const raw = await Payment.aggregate([
    { $match: { ...filter, user: new mongoose.Types.ObjectId(subscription.user), environment } },
    { $sort: { occurredAt: -1, _id: -1 } }, { $limit: 1200 },
    { $lookup: { from: "invoices", localField: "invoice", foreignField: "_id", as: "invoiceRecord" } },
    { $unwind: "$invoiceRecord" }, { $match: { $expr: { $eq: ["$invoiceRecord.user", "$user"] } } },
    { $project: { invoice: { $toString: "$invoice" }, subscription: { $toString: "$invoiceRecord.subscription" },
      amountInPaise: 1, status: 1, occurredAt: 1 } }
  ]);
  return predictRisk(raw, String(subscription._id), subscription.priceInPaise, environment);
}

module.exports = { predictRisk, paymentRisk };
