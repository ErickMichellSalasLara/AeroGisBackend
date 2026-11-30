import 'dotenv/config';
import { connectDb } from './db.js';
import { createApp } from './app.js';

const port = Number(process.env.PORT) || 8000;

try {
  await connectDb();
} catch (e) {
  console.error('No se pudo conectar a MongoDB. ¿Está corriendo mongod? ->', e.message);
  process.exit(1);
}
createApp().listen(port, () => console.log(`AeroGIS API en http://localhost:${port}/api/health`));
