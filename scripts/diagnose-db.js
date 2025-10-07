const { URL } = require('url');

console.log('> Diagnosing database configuration...');

const errors = [];
const databaseClient = process.env.DATABASE_CLIENT || 'sqlite';
const databaseUrl = process.env.DATABASE_URL;
const databasePath = process.env.DATABASE_PATH;

console.log(`DATABASE_CLIENT = ${databaseClient}`);

if (!databaseClient) {
  errors.push('DATABASE_CLIENT is undefined. Expected "sqlite" or "postgres".');
}

if (databaseClient === 'postgres') {
  if (!databaseUrl) {
    errors.push('DATABASE_URL must be defined when DATABASE_CLIENT=postgres.');
  } else {
    try {
      const url = new URL(databaseUrl);
      console.log(`- Host: ${url.hostname}`);
      console.log(`- Port: ${url.port || '(default 5432)'}`);
      console.log(`- Database: ${url.pathname.replace(/^\//, '') || '(none)'}`);
      if (url.password.includes('!') && !databaseUrl.includes('%21')) {
        errors.push('DATABASE_URL password contains unencoded !. Encode (!) as %21.');
      }
    } catch (error) {
      errors.push(`DATABASE_URL is invalid: ${error.message}`);
    }
  }
} else if (databaseClient === 'sqlite') {
  if (!databasePath) {
    errors.push('DATABASE_PATH must be defined when DATABASE_CLIENT=sqlite.');
  } else {
    console.log(`- SQLite path: ${databasePath}`);
  }
}

const sslMode = process.env.PGSSLMODE;
if (databaseClient === 'postgres') {
  console.log(`- PGSSLMODE = ${sslMode || '(not set)'}`);
  if (!sslMode) {
    console.log('  (info) Set PGSSLMODE=require if the provider enforces TLS.');
  }
}

const verbose = process.env.DB_DEBUG_VERBOSE === '1';
console.log(`- DB_DEBUG_VERBOSE enabled: ${verbose}`);

if (errors.length > 0) {
  console.error('\n[diagnose:db] Failures detected:');
  errors.forEach((err) => console.error(` - ${err}`));
  process.exit(1);
}

console.log('\n[diagnose:db] All checks passed.');
