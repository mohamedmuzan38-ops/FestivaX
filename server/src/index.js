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

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export async function createApp({ skipSeed = false } = {}) {
  await initSchema();
  if (!skipSeed) {
    await seedIfEmpty();
  }

  const app = express();
  app.use(helmet({ contentSecurityPolicy: false, crossOriginResourcePolicy: false }));
  app.use(cors({ origin: config.clientOrigin }));
  app.use(express.json({ limit: '20mb' }));

  const uploadsDir = path.resolve(__dirname, '..', 'uploads');
  fs.mkdirSync(uploadsDir, { recursive: true });
  app.use('/uploads', express.static(uploadsDir));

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

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Route API introuvable.' });
  });

  // Servir le build frontend en production si disponible
  const clientDist = path.resolve(__dirname, '..', '..', 'client', 'dist');
  if (fs.existsSync(clientDist)) {
    app.use(express.static(clientDist));
    app.get(/^(?!\/api).*/, (_req, res) => {
      res.sendFile(path.join(clientDist, 'index.html'));
    });
  }

  app.use(errorHandler);
  return app;
}

if (process.argv[1] && process.argv[1].endsWith('index.js')) {
  const app = await createApp();
  app.listen(config.port, config.host, () => {
    console.log(`FestivaX API prête sur http://localhost:${config.port} (PostgreSQL Supabase)`);
  });
}
