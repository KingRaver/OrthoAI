/**
 * Next.js Instrumentation Hook
 * Runs once at server startup to configure global settings
 * https://nextjs.org/docs/app/building-your-application/optimizing/instrumentation
 */

export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    // R1-54: refuse to start on anything but the encrypted data folder (when the check is on).
    const { assertEncryptedData } = await import('./app/lib/system/dataGuard');
    assertEncryptedData();
    const { logger } = await import('./app/lib/system/logger');

    // Configure undici (used by Next.js fetch) with bounded timeouts
    const { setGlobalDispatcher, Agent } = await import('undici');
    const { getLlmRequestTimeoutMs } = await import('./app/lib/llm/config');
    const { initializeMemory, getMemoryManager, closeStorage } = await import('./app/lib/memory');
    const { installShutdownHandlers, registerShutdownHandler } = await import('./app/lib/system/shutdownRegistry');
    const { disposeSttServiceIfInitialized } = await import('./app/lib/voice/server/sttService');
    const { disposePiperServiceIfInitialized } = await import('./app/lib/voice/server/piperService');
    const requestTimeoutMs = getLlmRequestTimeoutMs();

    setGlobalDispatcher(
      new Agent({
        headersTimeout: requestTimeoutMs,
        bodyTimeout: requestTimeoutMs,
        connectTimeout: Math.min(30000, requestTimeoutMs),

        // Keep connections alive
        keepAliveTimeout: Math.min(600000, requestTimeoutMs),
        keepAliveMaxTimeout: Math.min(600000, requestTimeoutMs),

        // Connection pool settings
        connections: 100,
        pipelining: 10,
      })
    );

    installShutdownHandlers();
    registerShutdownHandler('voice-stt', () => {
      disposeSttServiceIfInitialized();
    });
    registerShutdownHandler('voice-piper', () => {
      disposePiperServiceIfInitialized();
    });

    // The weekly learning run (Q30). It waits for an idle app and a week since the last run, and records its own failures.
    try {
      const { startLessonScheduler, stopLessonScheduler } = await import('./app/lib/learning/scheduler');
      const { runLearningRound } = await import('./app/lib/learning/rounds');
      const { stopSharedDetector } = await import('./app/lib/learning/privacyContext');
      startLessonScheduler(() => runLearningRound({ scheduled: true }));
      registerShutdownHandler('lesson-scheduler', () => {
        stopLessonScheduler();
        stopSharedDetector();
      });
    } catch (error) {
      logger.warn('Lesson scheduler did not start', { error: error instanceof Error ? error.message : String(error) }, 'instrumentation');
    }

    // Reconcile the independent lesson store even if Chroma is unavailable.
    const { retryLessonRechecks } = await import('./app/lib/learning/forgetting');
    try {
      await initializeMemory();
      logger.info('Startup initialization complete', { requestTimeoutMs }, 'instrumentation');
    } catch (error) {
      logger.warn('Startup initialization degraded', {
        requestTimeoutMs,
        error: error instanceof Error ? error.message : String(error),
      }, 'instrumentation');
    }
    // R02-M6: the bundled references and guideline templates are there from the first start.
    // Not awaited: the guidelines wait on the embedding server, and start-up does not.
    const { seedBundledKnowledge } = await import('./app/lib/knowledge/seedBundled');
    void seedBundledKnowledge()
      .then(summary => logger.info('Bundled knowledge ready', summary, 'instrumentation'))
      .catch(error => logger.warn('Bundled knowledge was not seeded', { error: String(error) }, 'instrumentation'));

    let cleanup: Promise<void> | undefined;
    const runCleanup = () => {
      cleanup ??= Promise.resolve().then(async () => {
        try {
          retryLessonRechecks();
        } catch (error) {
          logger.warn('Lesson cleanup will retry', { error: String(error) }, 'instrumentation');
        }
        await getMemoryManager().retryPendingDeletions();
      }).catch(error => {
        logger.warn('Search cleanup will retry', { error: String(error) }, 'instrumentation');
      }).finally(() => { cleanup = undefined; });
      return cleanup;
    };
    const cleanupTimer = setInterval(runCleanup, 60_000);
    cleanupTimer.unref();
    registerShutdownHandler('memory', async () => {
      clearInterval(cleanupTimer);
      const memory = getMemoryManager();
      await Promise.all([cleanup, memory.waitForBackgroundIdle(5000)]);
      closeStorage();
    });
    void runCleanup();
  }
}
