const RISK_HEAT_KEYWORDS = Object.freeze({
  high: Object.freeze(['high']),
  medium: Object.freeze(['medium', 'moderate']),
  low: Object.freeze(['low']),
});

function normalizeRiskHeatWords(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

function classifyRiskHeatValue(value) {
  const words = normalizeRiskHeatWords(value);
  if (!words.length) return 'unclassified';

  for (const category of ['high', 'medium', 'low']) {
    if (RISK_HEAT_KEYWORDS[category].some((keyword) => words.includes(keyword))) {
      return category;
    }
  }

  return 'unclassified';
}

function isHighRiskHeatValue(value) {
  return classifyRiskHeatValue(value) === 'high';
}

module.exports = {
  RISK_HEAT_KEYWORDS,
  normalizeRiskHeatWords,
  classifyRiskHeatValue,
  isHighRiskHeatValue,
};
