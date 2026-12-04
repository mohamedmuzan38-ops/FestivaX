import { testPostgresConnection, postgresPool } from './postgres.js';

try {
    await testPostgresConnection();
} finally {
    await postgresPool.end();
}