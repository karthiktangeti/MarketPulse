import assert from 'node:assert/strict';
import test from 'node:test';
import mongoose from 'mongoose';
import User from '../src/models/User.js';
import Company from '../src/models/Company.js';
import Contact from '../src/models/Contact.js';
import Lead from '../src/models/Lead.js';
import Activity from '../src/models/Activity.js';
import Campaign from '../src/models/Campaign.js';
import CampaignAccount from '../src/models/CampaignAccount.js';
import Task from '../src/models/Task.js';
import Notification from '../src/models/Notification.js';
import { getEffectiveTaskStatus } from '../src/utils/taskStatus.js';

const id = () => new mongoose.Types.ObjectId();
const invalid = async (doc, paths) => {
  await assert.rejects(doc.validate(), (error) => {
    for (const path of paths) assert.ok(error.errors[path], `expected validation error for ${path}`);
    return true;
  });
};
const uniqueIndexExists = (schema, expectedFields) => schema.indexes().some(([fields, options]) =>
  JSON.stringify(fields) === JSON.stringify(expectedFields) && options.unique === true,
);

test('registers exactly the nine explicitly named collections', () => {
  const models = [User, Company, Contact, Lead, Activity, Campaign, CampaignAccount, Task, Notification];
  assert.equal(models.length, 9);
  assert.deepEqual(models.map((model) => model.collection.name), [
    'users', 'companies', 'contacts', 'leads', 'activities', 'campaigns', 'campaignaccounts', 'tasks', 'notifications',
  ]);
});

test('required fields are validated for each model', async (t) => {
  await t.test('User', () => invalid(new User({}), ['firstName', 'lastName', 'email', 'passwordHash', 'role']));
  await t.test('Company', () => invalid(new Company({}), ['name', 'createdBy']));
  await t.test('Contact', () => invalid(new Contact({}), ['firstName', 'lastName', 'companyId']));
  await t.test('Lead', () => invalid(new Lead({}), ['title', 'companyId', 'assignedTo', 'status', 'createdBy']));
  await t.test('Activity', () => invalid(new Activity({}), ['eventId', 'eventType', 'occurredAt', 'companyId']));
  await t.test('Campaign', () => invalid(new Campaign({}), ['name', 'status', 'createdBy']));
  await t.test('CampaignAccount', () => invalid(new CampaignAccount({}), ['campaignId', 'companyId']));
  await t.test('Task', () => invalid(new Task({}), ['title', 'assignedTo', 'dueDate', 'status', 'priority', 'createdBy', 'companyId']));
  await t.test('Notification', () => invalid(new Notification({}), ['recipientId', 'type', 'title', 'message']));
});

test('enum and numeric constraints reject invalid values', async () => {
  await invalid(new User({ firstName: 'A', lastName: 'B', email: 'a@b.test', passwordHash: 'hash', role: 'Owner' }), ['role']);
  await invalid(new Company({ name: 'Acme', createdBy: id(), status: 'Unknown' }), ['status']);
  await invalid(new Company({ name: 'Acme', createdBy: id(), intentScore: -1 }), ['intentScore']);
  await invalid(new Company({ name: 'Acme', createdBy: id(), intentScore: 101 }), ['intentScore']);
  await invalid(new Company({ name: 'Acme', createdBy: id(), employeeCount: 1.5 }), ['employeeCount']);
  await invalid(new Company({ name: 'Acme', createdBy: id(), intentScore: 50, intentClassification: 'Low' }), ['intentClassification']);
  await invalid(new Lead({ title: 'Lead', companyId: id(), assignedTo: id(), status: 'Invalid', createdBy: id() }), ['status']);
  await invalid(new Lead({ title: 'Lead', companyId: id(), assignedTo: id(), status: 'New', createdBy: id(), estimatedValue: -1 }), ['estimatedValue']);
  await invalid(new Activity({ eventId: 'e1', visitorId: 'v1', eventType: 'invalid', occurredAt: new Date() }), ['eventType']);
  await invalid(new Campaign({ name: 'Campaign', status: 'Draft', createdBy: id(), targetCriteria: { minimumIntentScore: 101 } }), ['targetCriteria.minimumIntentScore']);
  await invalid(new Campaign({ name: 'Campaign', status: 'Draft', createdBy: id(), startDate: new Date('2026-02-02'), endDate: new Date('2026-02-01') }), ['endDate']);
  await invalid(new CampaignAccount({ campaignId: id(), companyId: id(), status: 'Invalid' }), ['status']);
  await invalid(new Task({ title: 'Task', assignedTo: id(), companyId: id(), dueDate: new Date(), status: 'Overdue', priority: 'High', createdBy: id() }), ['status']);
  await invalid(new Task({ title: 'Task', assignedTo: id(), companyId: id(), dueDate: new Date(), status: 'Pending', priority: 'Urgent', createdBy: id() }), ['priority']);
});

test('company intent classification matches each defined score band', async () => {
  for (const [intentScore, intentClassification] of [[0, 'Low'], [39, 'Low'], [40, 'Medium'], [69, 'Medium'], [70, 'High'], [100, 'High']]) {
    await new Company({ name: 'Acme', createdBy: id(), intentScore, intentClassification }).validate();
  }
});
test('lead notes remain bounded to 100 embedded entries', async () => {
  const base = { title: 'Lead', companyId: id(), assignedTo: id(), status: 'New', createdBy: id() };
  const note = () => ({ text: 'Follow-up note', author: id() });
  await new Lead({ ...base, notes: Array.from({ length: 100 }, note) }).validate();
  const overCap = new Lead({ ...base, notes: Array.from({ length: 100 }, note) });
  overCap.notes.push(note());
  await assert.rejects(overCap.validate(), (error) => error.errors.notes?.message === 'notes cannot exceed 100 embedded entries');
});
test('normalizes user email and excludes passwordHash and auth token version from serialization', () => {
  const user = new User({ firstName: 'First', lastName: 'Last', email: '  PERSON@EXAMPLE.COM ', passwordHash: 'secret-hash', role: 'Admin' });
  assert.equal(user.email, 'person@example.com');
  assert.equal(user.isActive, true);
  assert.equal(user.toJSON().passwordHash, undefined);
  assert.equal(user.toObject().passwordHash, undefined);
  assert.equal(user.toJSON().authTokenVersion, undefined);
  assert.equal(user.toObject().authTokenVersion, undefined);
  assert.equal(user.toJSON().mustChangePassword, undefined);
  assert.equal(user.toObject().adminManagementVersion, undefined);
  assert.equal(User.schema.path('passwordHash').options.select, false);
  assert.equal(User.schema.path('authTokenVersion').options.select, false);
  assert.equal(User.schema.path('mustChangePassword').options.select, false);
  assert.equal(User.schema.path('adminManagementVersion').options.select, false);
});

test('all nine schemas use timestamps and declared defaults', () => {
  for (const model of [User, Company, Contact, Lead, Activity, Campaign, CampaignAccount, Task, Notification]) {
    assert.equal(model.schema.options.timestamps, true, `${model.modelName} timestamps`);
  }
  assert.equal(new User({}).isActive, true);
  assert.equal(new User({}).mustChangePassword, false);
  const company = new Company({});
  assert.equal(company.intentScore, 0);
  assert.equal(company.intentClassification, 'Low');
  assert.equal(company.status, 'Prospect');
  assert.equal(company.isArchived, false);
  assert.equal(new Campaign({}).isArchived, false);
  assert.ok(new CampaignAccount({}).addedAt instanceof Date);
  assert.equal(new Notification({}).isRead, false);
});

test('unique index definitions cover email, eventId, and campaign-company pair', () => {
  assert.equal(uniqueIndexExists(User.schema, { email: 1 }), true);
  assert.equal(uniqueIndexExists(Activity.schema, { eventId: 1 }), true);
  assert.equal(uniqueIndexExists(CampaignAccount.schema, { campaignId: 1, companyId: 1 }), true);
});

test('activity requires companyId or visitorId', async () => {
  const base = { eventId: 'event-1', eventType: 'homepage_visit', occurredAt: new Date() };
  await invalid(new Activity(base), ['companyId']);
  await new Activity({ ...base, visitorId: 'visitor-1' }).validate();
  await new Activity({ ...base, companyId: id() }).validate();
});

test('task requires companyId, leadId, or both', async () => {
  const base = { title: 'Follow up', assignedTo: id(), dueDate: new Date(), status: 'Pending', priority: 'Medium', createdBy: id() };
  await invalid(new Task(base), ['companyId']);
  await new Task({ ...base, companyId: id() }).validate();
  await new Task({ ...base, leadId: id() }).validate();
  await new Task({ ...base, companyId: id(), leadId: id() }).validate();
});

test('effective task status derives Overdue without adding it to stored status enum', () => {
  const now = new Date('2026-12-08T12:00:00Z');
  const past = new Date('2026-12-07T12:00:00Z');
  const future = new Date('2026-12-09T12:00:00Z');
  assert.equal(getEffectiveTaskStatus({ status: 'Pending', dueDate: past }, now), 'Overdue');
  assert.equal(getEffectiveTaskStatus({ status: 'In Progress', dueDate: past }, now), 'Overdue');
  assert.equal(getEffectiveTaskStatus({ status: 'Pending', dueDate: now }, now), 'Pending');
  assert.equal(getEffectiveTaskStatus({ status: 'In Progress', dueDate: now }, now), 'In Progress');
  assert.equal(getEffectiveTaskStatus({ status: 'Pending', dueDate: undefined }, now), 'Pending');
  assert.equal(getEffectiveTaskStatus({ status: 'In Progress', dueDate: new Date('invalid') }, now), 'In Progress');
  assert.equal(getEffectiveTaskStatus({ status: 'Completed', dueDate: undefined }, now), 'Completed');
  assert.equal(getEffectiveTaskStatus({ status: 'In Progress', dueDate: past }, now), 'Overdue');
  assert.equal(getEffectiveTaskStatus({ status: 'Completed', dueDate: past }, now), 'Completed');
  assert.equal(getEffectiveTaskStatus({ status: 'Pending', dueDate: future }, now), 'Pending');
  assert.equal(Task.schema.path('status').enumValues.includes('Overdue'), false);
  const task = new Task({ title: 'Follow up', assignedTo: id(), companyId: id(), dueDate: past, status: 'Pending', priority: 'Low', createdBy: id() });
  assert.equal(task.effectiveStatus, 'Overdue');
});






test('Activity accepts each of the six supported event types', async () => {
  const eventTypes = [
    'homepage_visit',
    'product_page_visit',
    'pricing_page_visit',
    'brochure_download',
    'contact_form_submission',
    'repeated_visit',
  ];
  assert.deepEqual(Activity.schema.path('eventType').enumValues, eventTypes);
  for (const eventType of eventTypes) {
    await new Activity({ eventId: `event-${eventType}`, visitorId: 'visitor-1', eventType, occurredAt: new Date() }).validate();
  }
});

test('Notification recipient ref and independent read-state fields are defined', () => {
  const recipientPath = Notification.schema.path('recipientId');
  assert.equal(recipientPath.options.ref, 'User');
  assert.equal(recipientPath.isRequired, true);

  const notification = new Notification({ recipientId: id(), type: 'test', title: 'Title', message: 'Message' });
  assert.equal(notification.isRead, false);
  assert.equal(notification.readAt, undefined);

  notification.isRead = true;
  assert.equal(notification.readAt, undefined);

  const timestamp = new Date('2026-12-08T12:00:00Z');
  const independentlyStamped = new Notification({ recipientId: id(), type: 'test', title: 'Title', message: 'Message', readAt: timestamp });
  assert.equal(independentlyStamped.isRead, false);
  assert.equal(independentlyStamped.readAt, timestamp);
});
