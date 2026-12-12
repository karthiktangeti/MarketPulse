import { z } from 'zod';

const EVENT_TYPES = [
  'homepage_visit',
  'product_page_visit',
  'pricing_page_visit',
  'brochure_download',
  'contact_form_submission',
  'repeated_visit',
];
const pageEventTypes = new Set(['homepage_visit', 'product_page_visit', 'pricing_page_visit', 'repeated_visit']);
const slug = z.string().min(1).max(100).regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/);
const metadataSchema = z.union([
  z.object({ assetId: slug }).strict(),
  z.object({ formId: slug }).strict(),
  z.object({}).strict(),
]);

function normalizeRelativePath(path, context) {
  if (path.length > 2048
    || !path.startsWith('/')
    || path.startsWith('//')
    || path.includes('\\')
    || /%(?![A-Fa-f0-9]{2})/.test(path)) {
    context.addIssue({ code: 'custom', message: 'Invalid page path' });
    return z.NEVER;
  }

  try {
    const parsed = new URL(path, 'https://tracking.invalid');
    if (parsed.origin !== 'https://tracking.invalid'
      || parsed.username
      || parsed.password
      || parsed.search
      || parsed.hash
      || parsed.pathname.length > 2048) {
      context.addIssue({ code: 'custom', message: 'Invalid page path' });
      return z.NEVER;
    }
    return parsed.pathname;
  } catch {
    context.addIssue({ code: 'custom', message: 'Invalid page path' });
    return z.NEVER;
  }
}

export function createTrackingEventRequestSchema({ tokenMode, formId, now = Date.now() }) {
  const eventSchema = z.object({
    eventId: z.string().uuid().max(100),
    eventType: z.enum(EVENT_TYPES),
    page: z.string().min(1).max(2048).transform(normalizeRelativePath),
    occurredAt: z.string().datetime({ offset: true }).optional(),
    metadata: metadataSchema.optional(),
  }).strict().superRefine((event, context) => {
    if (pageEventTypes.has(event.eventType) && event.metadata !== undefined) {
      context.addIssue({ code: 'custom', path: ['metadata'], message: 'Metadata is not accepted for this event type' });
    }

    if (event.eventType === 'brochure_download'
      && event.metadata !== undefined
      && !Object.hasOwn(event.metadata, 'assetId')) {
      context.addIssue({ code: 'custom', path: ['metadata'], message: 'A public asset identifier is required' });
    }

    if (event.eventType === 'contact_form_submission') {
      if (!formId || !event.metadata || !Object.hasOwn(event.metadata, 'formId') || event.metadata.formId !== formId) {
        context.addIssue({ code: 'custom', path: ['metadata'], message: 'A configured contact form identifier is required' });
      }
    }

    if (event.metadata !== undefined && Buffer.byteLength(JSON.stringify(event.metadata), 'utf8') > 768) {
      context.addIssue({ code: 'custom', path: ['metadata'], message: 'Metadata exceeds the permitted size' });
    }

    if (event.occurredAt !== undefined) {
      const occurredAt = Date.parse(event.occurredAt);
      if (occurredAt < now - (30 * 24 * 60 * 60 * 1000) || occurredAt > now + (5 * 60 * 1000)) {
        context.addIssue({ code: 'custom', path: ['occurredAt'], message: 'Event timestamp is outside the accepted window' });
      }
    }
  });

  const bodyShape = { events: z.array(eventSchema).min(1).max(20) };
  if (tokenMode === 'localStorage') bodyShape.visitorToken = z.string().min(1).max(4096);
  return z.object(bodyShape).strict();
}

export { EVENT_TYPES as TRACKING_EVENT_TYPES };
