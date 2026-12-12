export function requestLogger(logger) {
  return (req, res, next) => {
    const startedAt = process.hrtime.bigint();
    res.once('finish', () => {
      const durationMs = Number(process.hrtime.bigint() - startedAt) / 1e6;
      logger.info('http_request', {
        method: req.method,
        status: res.statusCode,
        durationMs: Math.round(durationMs),
      });
    });
    next();
  };
}
