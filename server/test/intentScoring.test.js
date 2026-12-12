import assert from 'node:assert/strict';
import test from 'node:test';
import mongoose from 'mongoose';
import {
  ACTIVITY_SCORE_WEIGHTS,
  classifyIntentScore,
  normalizeIntentScore,
  refreshCompanyIntentScore,
} from '../src/services/intentScoringService.js';

test('all approved Activity types have their exact weights', () => {
  assert.deepEqual(ACTIVITY_SCORE_WEIGHTS, {
    homepage_visit: 5,
    product_page_visit: 10,
    pricing_page_visit: 20,
    brochure_download: 15,
    contact_form_submission: 30,
    repeated_visit: 10,
  });
});

test('intent score is normalized to 0–100 and uses the exact classification boundaries', () => {
  assert.equal(normalizeIntentScore(-5), 0);
  assert.equal(normalizeIntentScore(0), 0);
  assert.equal(normalizeIntentScore(38.6), 39);
  assert.equal(normalizeIntentScore(101), 100);
  assert.equal(normalizeIntentScore(Number.NaN), 0);
  for (const [score, band] of [[0, 'Low'], [39, 'Low'], [40, 'Medium'], [69, 'Medium'], [70, 'High'], [100, 'High']]) {
    assert.equal(classifyIntentScore(score), band, `score ${score}`);
  }
});

test('score refresh aggregates persisted Company-associated events and writes score plus band in the transaction', async () => {
  const companyId = new mongoose.Types.ObjectId();
  const session = { id: 'transaction-session' };
  let pipeline;
  let update;
  let options;
  const ActivityModel = {
    aggregate(stages) {
      pipeline = stages;
      return { session(value) { assert.equal(value, session); return this; }, async exec() { return [{ total: 105 }]; } };
    },
  };
  const CompanyModel = {
    async updateOne(filter, updateDoc, updateOptions) {
      assert.equal(String(filter._id), String(companyId));
      assert.equal(filter.isArchived, false);
      update = updateDoc;
      options = updateOptions;
      return { matchedCount: 1 };
    },
  };

  const result = await refreshCompanyIntentScore({ ActivityModel, CompanyModel, companyId, session });

  assert.deepEqual(result, { intentScore: 100, intentClassification: 'High' });
  assert.deepEqual(pipeline[0], { $match: { companyId } });
  assert.equal(Object.keys(pipeline[1].$group.total.$sum.$switch.branches).length, 6);
  assert.deepEqual(update, { $set: { intentScore: 100, intentClassification: 'High' } });
  assert.equal(options.session, session);
  assert.equal(options.runValidators, true);
});

test('score refresh aborts when the active Company guard no longer matches', async () => {
  const ActivityModel = { aggregate() { return { session() { return this; }, async exec() { return [{ total: 30 }]; } }; } };
  const CompanyModel = { async updateOne() { return { matchedCount: 0 }; } };
  await assert.rejects(
    refreshCompanyIntentScore({ ActivityModel, CompanyModel, companyId: new mongoose.Types.ObjectId(), session: {} }),
    (error) => error.code === 'COMPANY_NOT_SCORABLE',
  );
});
