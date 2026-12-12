import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { config } from './config.js';
import { initSchema } from './db/database.js';
import { seedIfEmpty } from './db/seed.js';
import { errorHandler } from './middleware/errorHandler.js';
import authRoutes from './routes/auth.js';
import eventsRoutes from './routes/events.js';
import ordersRoutes from './routes/orders.js';
import ticketsRoutes from './routes/tickets.js';
import scanRoutes from './routes/scan.js';
import dashboardRoutes from './routes/dashboard.js';
import adminRoutes from './routes/admin.js';
import paymentsRoutes from './routes/payments.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const isServerless = Boolean(process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME);

export async function createApp({ skipSeed = false } = {}) {
  await initSchema();
  if (!skipSeed) {
    await seedIfEmpty();
  }

  const app = express();
  app.use(helmet({ contentSecurityPolicy: false, crossOriginResourcePolicy: false }));
  app.use(cors({ origin: config.clientOrigin }));
  app.use(
    express.json({
      limit: '20mb',
      verify: (req, _res, buf) => {
        req.rawBody = buf.toString('utf8');
      },
    })
  );

  const uploadsDir = path.resolve(__dirname, '..', 'uploads');
  if (!isServerless) {
    fs.mkdirSync(uploadsDir, { recursive: true });
  }
  if (fs.existsSync(uploadsDir)) {
    app.use('/uploads', express.static(uploadsDir));
  }

  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      service: 'festivax-api',
      database: 'postgresql',
      timestamp: new Date().toISOString(),
    });
  });

  app.use('/api/auth', authRoutes);
  app.use('/api/events', eventsRoutes);
  app.use('/api/orders', ordersRoutes);
  app.use('/api/tickets', ticketsRoutes);
  app.use('/api/scan', scanRoutes);
  app.use('/api/dashboard', dashboardRoutes);
  app.use('/api/admin', adminRoutes);
  app.use('/api/payments', paymentsRoutes);

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Route API introuvable.' });
  });

  // Servir le build frontend en production Node classique (hors Vercel CDN)
  const clientDist = path.resolve(__dirname, '..', '..', 'client', 'dist');
  if (!isServerless && fs.existsSync(clientDist)) {
    app.use(express.static(clientDist));
    app.get(/^(?!\/api).*/, (_req, res) => {
      res.sendFile(path.join(clientDist, 'index.html'));
    });
  }

  app.use(errorHandler);
  return app;
}

let cachedAppPromise = null;

async function getServerlessApp() {
  if (!cachedAppPromise) {
    cachedAppPromise = createApp({ skipSeed: true }).catch((err) => {
      cachedAppPromise = null;
      throw err;
    });
  }
  return cachedAppPromise;
}

export default async function handler(req, res) {
  try {
    const app = await getServerlessApp();
    return app(req, res);
  } catch (err) {
    console.error('[FestivaX Serverless Init Error]', err);
    res.statusCode = 500;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ error: 'Erreur de démarrage du serveur API.' }));
  }
}

const isDirectRun =
  !isServerless &&
  process.argv[1] &&
  path.resolve(process.argv[1]) === __filename;

if (isDirectRun) {
  const app = await createApp();
  app.listen(config.port, config.host, () => {
    console.log(`FestivaX API prête sur http://localhost:${config.port} (PostgreSQL Supabase)`);
  });
}
