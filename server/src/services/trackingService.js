import { createHash } from 'node:crypto';
import Activity from '../models/Activity.js';
import Company from '../models/Company.js';
import mongoose from 'mongoose';
import { refreshCompanyIntentScore } from './intentScoringService.js';
import { AppError } from '../utils/appError.js';
import { z } from 'zod';

const serverMetadataSchema = z.object({
  requestFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  identification: z.object({
    method: z.enum(['configured_site_mapping', 'selected_contact_company']),
    confidence: z.literal('simulated'),
  }).strict().optional(),
  associationStatus: z.literal('unassociated_archived_company').optional(),
}).strict();

function stableValue(value) {
  if (Array.isArray(value)) return value.map(stableValue);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, stableValue(value[key])]));
  }
  return value;
}

function fingerprintFor(siteId, event) {
  const hasClientTimestamp = event.occurredAt !== undefined;
  const payload = {
    siteId,
    eventId: event.eventId,
    eventType: event.eventType,
    page: event.page,
    occurredAtProvided: hasClientTimestamp,
    occurredAt: hasClientTimestamp ? new Date(event.occurredAt).toISOString() : null,
    metadata: event.metadata ?? null,
  };
  return createHash('sha256').update(JSON.stringify(stableValue(payload))).digest('hex');
}

function databaseUnavailable() {
  return new AppError(503, 'TRACKING_INGESTION_UNAVAILABLE', 'Tracking ingestion is temporarily unavailable');
}

export function createTrackingService({
  config,
  trackingIndexVerifier,
  ActivityModel = Activity,
  CompanyModel = Company,
  startSession = () => mongoose.connection.startSession(),
  clock = () => Date.now(),
  logger = { warn() {}, error() {} },
} = {}) {
  if (!config?.tracking?.enabled) throw new Error('Tracking service requires enabled tracking configuration');

  async function requireVerifiedUniqueIndex() {
    try {
      const status = await trackingIndexVerifier?.ensureFresh?.();
      if (status?.state !== 'available') throw databaseUnavailable();
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw databaseUnavailable();
    }
  }

  async function getAssociatedCompany(claims) {
    const companyId = claims.companyId || config.tracking.companyId;
    if (!companyId) {
      throw new AppError(404, 'TRACKING_SITE_NOT_FOUND', 'Tracking site not found');
    }
    try {
      return await CompanyModel.findById(companyId)
        .select('_id isArchived')
        .lean();
    } catch {
      throw databaseUnavailable();
    }
  }

  async function findExistingFingerprint(eventId) {
    const existing = await ActivityModel.findOne({ eventId })
      .select('metadata._system.requestFingerprint')
      .lean();
    return existing?.metadata?._system?.requestFingerprint ?? null;
  }

  async function persistOne(event, claims, company) {
    const requestFingerprint = fingerprintFor(config.tracking.siteId, event);
    const associationAvailable = Boolean(company);
    const archived = company?.isArchived === true;
    const companyId = claims.companyId || config.tracking.companyId;
    const systemMetadata = {
      requestFingerprint,
      ...(associationAvailable
        ? { identification: { method: claims.companyId ? 'selected_contact_company' : 'configured_site_mapping', confidence: 'simulated' } }
        : {}),
      ...(archived ? { associationStatus: 'unassociated_archived_company' } : {}),
    };
    const validatedSystemMetadata = serverMetadataSchema.safeParse(systemMetadata);
    if (!validatedSystemMetadata.success) throw databaseUnavailable();

    const metadata = { ...(event.metadata ?? {}), _system: validatedSystemMetadata.data };
    if (Buffer.byteLength(JSON.stringify(metadata), 'utf8') > 1024) {
      return {
        eventId: event.eventId,
        status: 'failed',
        error: { code: 'EVENT_PERSISTENCE_FAILED', message: 'Event could not be processed' },
      };
    }

    const document = {
      eventId: event.eventId,
      eventType: event.eventType,
      page: event.page,
      occurredAt: event.occurredAt === undefined ? new Date(clock()) : new Date(event.occurredAt),
      visitorId: claims.visitorId,
      sessionId: claims.sessionId,
      metadata,
      ...(associationAvailable && !archived ? { companyId } : {}),
    };

    try {
      if (document.companyId) {
        const session = await startSession();
        try {
          await session.withTransaction(async () => {
            await ActivityModel.create([document], { session });
            await refreshCompanyIntentScore({ ActivityModel, CompanyModel, companyId: document.companyId, session });
          });
        } finally {
          await session.endSession();
        }
      } else {
        await ActivityModel.create(document);
      }
      return { eventId: event.eventId, status: 'accepted' };
    } catch (error) {
      if (error?.code === 'COMPANY_NOT_SCORABLE') {
        try {
          const latestCompany = await CompanyModel.findById(companyId).select('_id isArchived').lean();
          if (!latestCompany || latestCompany.isArchived) {
            const visitorOnlyDocument = { ...document };
            delete visitorOnlyDocument.companyId;
            visitorOnlyDocument.metadata = { ...visitorOnlyDocument.metadata };
            visitorOnlyDocument.metadata._system = latestCompany?.isArchived
              ? {
                ...visitorOnlyDocument.metadata._system,
                identification: { method: claims.companyId ? 'selected_contact_company' : 'configured_site_mapping', confidence: 'simulated' },
                associationStatus: 'unassociated_archived_company',
              }
              : { requestFingerprint };
            // Recompute the fingerprint for the changed, server-owned association outcome.
            await ActivityModel.create(visitorOnlyDocument);
            return { eventId: event.eventId, status: 'accepted' };
          }
        } catch (fallbackError) {
          if (fallbackError?.code === 11000) {
            try {
              const persistedFingerprint = await findExistingFingerprint(event.eventId);
              if (persistedFingerprint) return { eventId: event.eventId, status: persistedFingerprint === requestFingerprint ? 'duplicate' : 'conflict' };
            } catch { /* Report a safe per-event failure below. */ }
          }
          logger.error('tracking_event_persist_failed', { errorName: fallbackError?.name || 'Error' });
        }
      }
      if (error?.code === 11000) {
        try {
          const persistedFingerprint = await findExistingFingerprint(event.eventId);
          if (persistedFingerprint) {
            return {
              eventId: event.eventId,
              status: persistedFingerprint === requestFingerprint ? 'duplicate' : 'conflict',
            };
          }
        } catch (lookupError) {
          logger.error('tracking_event_duplicate_lookup_failed', { errorName: lookupError?.name || 'Error' });
        }
      } else {
        logger.error('tracking_event_persist_failed', { errorName: error?.name || 'Error' });
      }
      return {
        eventId: event.eventId,
        status: 'failed',
        error: { code: 'EVENT_PERSISTENCE_FAILED', message: 'Event could not be processed' },
      };
    }
  }

  return Object.freeze({
    async ingest(events, claims) {
      await requireVerifiedUniqueIndex();
      const company = await getAssociatedCompany(claims);

      const results = [];
      for (const event of events) results.push(await persistOne(event, claims, company));
      return results;
    },
  });
}

export { fingerprintFor as trackingRequestFingerprint };
