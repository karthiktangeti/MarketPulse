import express from 'express';

const trackingDisabledStatus = Object.freeze({
  state: 'unavailable',
  reason: 'tracking_disabled',
  lastVerifiedAt: null,
});

export function createHealthRouter({ isDatabaseConnected, getTrackingIndexStatus = () => trackingDisabledStatus }) {
  const router = express.Router();

  router.get('/', (_req, res) => {
    res.status(200).json({
      success: true,
      message: 'MarketPulse API is running',
      data: { status: 'healthy' },
    });
  });

  router.get('/live', (_req, res) => {
    res.status(200).json({ success: true, data: { status: 'alive' } });
  });

  router.get('/ready', (_req, res) => {
    const connected = isDatabaseConnected();
    const trackingIndex = getTrackingIndexStatus();
    res.status(connected ? 200 : 503).json({
      success: connected,
      data: {
        status: connected ? 'ready' : 'not_ready',
        dependencies: {
          database: connected ? 'connected' : 'disconnected',
          trackingIngestion: trackingIndex.state,
        },
        trackingIndexVerifiedAt: trackingIndex.lastVerifiedAt,
        trackingIngestionReason: trackingIndex.reason,
      },
    });
  });

  return router;
}
