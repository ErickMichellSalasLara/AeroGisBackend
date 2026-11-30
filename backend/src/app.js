import express from 'express';
import cors from 'cors';
import { crudRouter } from './crud.js';
import * as v from './validators.js';
import { analyzeRoute } from './analysis.js';
import { getDb } from './db.js';
import { wrap } from './http.js';

export function createApp() {
  const app = express();

  // CORS: solo los orígenes de tu frontend (variable CORS_ORIGINS).
  const origins = (process.env.CORS_ORIGINS || 'http://localhost:3000,http://localhost:5500').split(',').map((s) => s.trim());
  app.use(cors({ origin: origins }));
  app.use(express.json({ limit: '2mb' }));

  // Salud: confirma que el servidor responde Y que MongoDB contesta.
  app.get('/api/health', async (_req, res) => {
    try {
      const db = getDb();
      await db.command({ ping: 1 });
      res.json({ ok: true, db: db.databaseName, time: new Date().toISOString() });
    } catch {
      res.status(503).json({ ok: false, error: 'MongoDB no responde.' });
    }
  });

  // Análisis de ruta (lo consume el frontend: src/js/services/routeApi.js)
  app.post('/api/routes/analyze', wrap(async (req, res) => {
    const geofences = await getDb().collection('geocercas').find({}).toArray();
    res.json(analyzeRoute(req.body, geofences));
  }));

  // CRUD por colección
  app.use('/api/waypoints', crudRouter({ collection: 'waypoints', prefix: 'WPT', ...v.waypoints }));
  app.use('/api/rutas', crudRouter({ collection: 'rutas', prefix: 'RUT', ...v.rutas }));
  app.use('/api/geocercas', crudRouter({ collection: 'geocercas', prefix: 'GEO', ...v.geocercas }));
  app.use('/api/marcadores', crudRouter({ collection: 'marcadores', prefix: 'MRK', ...v.marcadores }));
  app.use('/api/aeronaves', crudRouter({ collection: 'aeronaves', prefix: 'ACF' }));
  app.use('/api/vuelos', crudRouter({ collection: 'vuelos', prefix: 'VUELO' }));
  app.use('/api/trayectorias', crudRouter({ collection: 'trayectorias', prefix: 'TRAY' }));

  app.use((_req, res) => res.status(404).json({ error: 'Ruta no encontrada.' }));
  // Manejador de errores: respeta el status de httpError; lo demás es 500.
  app.use((err, _req, res, _next) => {
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'JSON inválido.' });
    const status = err.status || 500;
    if (status === 500) console.error(err);
    res.status(status).json({ error: status === 500 ? 'Error interno del servidor.' : err.message });
  });
  return app;
}
