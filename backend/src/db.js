// Conexión única a MongoDB (se reutiliza en toda la app).
import { MongoClient } from 'mongodb';

let client = null;
let db = null;

export async function connectDb() {
  const uri = process.env.MONGO_URI || 'mongodb://127.0.0.1:27017';
  client = new MongoClient(uri, { serverSelectionTimeoutMS: 5000 });
  await client.connect();
  db = client.db(process.env.DB_NAME || 'aero_gis');
  return db;
}

export const getDb = () => {
  if (!db) throw new Error('La base de datos no está conectada todavía.');
  return db;
};

// Solo para pruebas: permite inyectar una base falsa.
export const setDb = (fake) => { db = fake; };

export const closeDb = () => client?.close();
