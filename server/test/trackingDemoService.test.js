import assert from 'node:assert/strict';
import test from 'node:test';
import { createTrackingDemoService } from '../src/services/trackingDemoService.js';

const contactId = '507f1f77bcf86cd799439011';
const companyId = '507f1f77bcf86cd799439012';
const userId = '507f1f77bcf86cd799439013';

function serviceWith(result) {
  let pipeline;
  const ContactModel = { aggregate: (value) => { pipeline = value; return { exec: async () => result }; } };
  const CompanyModel = { collection: { name: 'companies' } };
  return { service: createTrackingDemoService({ ContactModel, CompanyModel }), getPipeline: () => pipeline };
}

test('demo contact lookup scopes a Sales Representative to their active Companies in MongoDB', async () => {
  const { service, getPipeline } = serviceWith([{ email: 'contact@example.test', companyId }]);
  assert.deepEqual(await service.resolveContactCompany({ userId, role: 'Sales Representative' }, contactId), { companyId });
  const pipeline = getPipeline();
  assert.equal(String(pipeline[0].$match._id), contactId);
  const companyLookup = pipeline.find((stage) => stage.$lookup).$lookup;
  assert.equal(companyLookup.from, 'companies');
  assert.equal(companyLookup.pipeline[0].$match.isArchived, false);
  assert.equal(String(companyLookup.pipeline[0].$match.assignedTo), userId);
  assert.deepEqual(pipeline.find((stage) => stage.$project).$project, {
    email: 1,
    companyId: { $arrayElemAt: ['$_authorizedCompany._id', 0] },
  });
});

test('Admin uses the same active Company and Contact email requirements without a representative scope', async () => {
  const { service, getPipeline } = serviceWith([{ email: 'contact@example.test', companyId }]);
  assert.deepEqual(await service.resolveContactCompany({ userId, role: 'Admin' }, contactId), { companyId });
  const companyMatch = getPipeline().find((stage) => stage.$lookup).$lookup.pipeline[0].$match;
  assert.equal(companyMatch.isArchived, false);
  assert.equal(Object.hasOwn(companyMatch, 'assignedTo'), false);
});

test('missing or out-of-scope Contacts are indistinguishable and Contacts without email cannot start a demo', async () => {
  const missing = serviceWith([]).service;
  await assert.rejects(missing.resolveContactCompany({ userId, role: 'Sales Representative' }, contactId), (error) => error.statusCode === 404 && error.code === 'CONTACT_NOT_FOUND');
  const noEmail = serviceWith([{ email: ' ', companyId }]).service;
  await assert.rejects(noEmail.resolveContactCompany({ userId, role: 'Admin' }, contactId), (error) => error.statusCode === 400 && error.code === 'DEMO_CONTACT_EMAIL_REQUIRED');
});
