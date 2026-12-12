import mongoose from 'mongoose';

export const ACTIVITY_SCORE_WEIGHTS = Object.freeze({
  homepage_visit: 5,
  product_page_visit: 10,
  pricing_page_visit: 20,
  brochure_download: 15,
  contact_form_submission: 30,
  repeated_visit: 10,
});

export function classifyIntentScore(score) {
  if (score <= 39) return 'Low';
  if (score <= 69) return 'Medium';
  return 'High';
}

export function normalizeIntentScore(total) {
  const safeTotal = Number.isFinite(total) ? Math.max(0, total) : 0;
  return Math.min(100, Math.round(safeTotal));
}

export async function refreshCompanyIntentScore({ ActivityModel, CompanyModel, companyId, session }) {
  const activityCompanyId = companyId instanceof mongoose.Types.ObjectId
    ? companyId
    : new mongoose.Types.ObjectId(String(companyId));
  // This ranks observed demo-site activity; simulated Company association and
  // client-reported repeated_visit are not treated as verified identity evidence.
  const [totals = { total: 0 }] = await ActivityModel.aggregate([
    { $match: { companyId: activityCompanyId } },
    {
      $group: {
        _id: null,
        total: {
          $sum: {
            $switch: {
              branches: Object.entries(ACTIVITY_SCORE_WEIGHTS).map(([eventType, points]) => ({
                case: { $eq: ['$eventType', eventType] },
                then: points,
              })),
              default: 0,
            },
          },
        },
      },
    },
  ]).session(session).exec();
  const intentScore = normalizeIntentScore(totals.total);
  const intentClassification = classifyIntentScore(intentScore);
  const result = await CompanyModel.updateOne(
    { _id: companyId, isArchived: false },
    { $set: { intentScore, intentClassification } },
    { session, runValidators: true },
  );
  if ((result.matchedCount ?? result.n ?? 0) !== 1) {
    const error = new Error('Company became unavailable during intent scoring');
    error.code = 'COMPANY_NOT_SCORABLE';
    throw error;
  }
  return { intentScore, intentClassification };
}
