'use strict';

const app = require('./app');
const env = require('./config/env');
const { verifyConnection } = require('./config/db');
const { ensureSchema } = require('./db/ensureSchema');

async function start() {
  try {
    await verifyConnection();
    console.log(`MySQL connected (${env.db.database}@${env.db.host}:${env.db.port}).`);
  } catch (error) {
    console.error('Could not reach MySQL:', error.message);
    process.exit(1);
  }
  // Add any new columns this version needs (additive, idempotent).
  await ensureSchema();
  // TEMPORARY: JLL material diagnostic, shown on /api/health.
  require('./db/jllDiag').jllDiag()
    .then((d) => { require('./db/ensureSchema').startup.jllDiag = d; })
    .catch((e) => { require('./db/ensureSchema').startup.jllDiag = `ERR ${e.message}`; });

  app.listen(env.port, () => {
    console.log(`Architecture ERP API listening on http://localhost:${env.port}`);
  });
}

start();
