// The storefront's entry: read the settings, listen.

import { readConfig } from './config.js';
import { buildServer } from './server.js';

const config = readConfig();
const app = buildServer({ config, logger: true });

app.listen({ port: config.port, host: '0.0.0.0' }).catch((error) => {
  app.log.error(error);
  process.exit(1);
});
