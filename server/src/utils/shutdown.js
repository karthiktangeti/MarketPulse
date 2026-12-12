export function createShutdownHandler({ server, disconnect, logger, timeoutMs = 10000 }) {
  let shutdownPromise;
  return function shutdown() {
    if (shutdownPromise) return shutdownPromise;
    shutdownPromise = (async () => {
      let closeError;
      if (server.listening) {
        try {
          await new Promise((resolve, reject) => {
            const timeout = setTimeout(() => server.closeAllConnections?.(), timeoutMs);
            timeout.unref?.();
            server.close((error) => {
              clearTimeout(timeout);
              if (error) reject(error);
              else resolve();
            });
          });
        } catch (error) {
          closeError = error;
        }
      }

      let disconnectError;
      try {
        await disconnect();
      } catch (error) {
        disconnectError = error;
      }

      if (closeError || disconnectError) {
        throw new AggregateError([closeError, disconnectError].filter(Boolean), 'Graceful shutdown failed');
      }
      logger.info('shutdown_complete');
    })();
    return shutdownPromise;
  };
}
