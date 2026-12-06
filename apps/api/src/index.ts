import { createApp } from './app';
import { config } from './lib/config';
import { prisma } from './lib/prisma';

const app = createApp();

const server = app.listen(config.port, () => {
  console.log(`Samuel Academy API ready at http://localhost:${config.port}`);
  // SEC10-01: the limiter's counters live in this process only, so they are not
  // shared with any other instance. Surface the constraint at startup instead of
  // letting it fail silently in a scaled-out deployment.
  console.warn(
    '[security] rate limiting is in-process: counters are not shared between instances. ' +
      'Run a single API instance, or place a trusted proxy / platform rate limit in front ' +
      '(set TRUST_PROXY when behind a proxy) before scaling out.',
  );
});

async function shutdown() {
  server.close(async () => {
    await prisma.$disconnect();
    process.exit(0);
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
