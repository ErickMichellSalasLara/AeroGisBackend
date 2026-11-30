/**
 * Fábrica de rutas CRUD para una colección de MongoDB.
 *   GET    /          lista (paginada: ?limit=100&skip=0; filtro opcional ?fuente=manual)
 *   GET    /:id       uno
 *   POST   /          crear (si no mandas _id, se genera uno: PREFIJO-XXXXXXXX)
 *   PUT    /:id       reemplazar el documento completo
 *   PATCH  /:id       actualizar solo los campos enviados
 *   DELETE /:id       borrar
 * Los _id de tus datos son strings (p. ej. "WPT-VOR-MEX"), no ObjectId.
 */
import { Router } from 'express';
import { randomBytes } from 'node:crypto';
import { getDb } from './db.js';
import { httpError, wrap } from './http.js';

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

export function crudRouter({ collection, prefix, normalize = (d) => d, validate = async () => {}, beforeDelete = async () => {} }) {
  const r = Router();
  const col = () => getDb().collection(collection);

  r.get('/', wrap(async (req, res) => {
    const limit = Math.min(Math.max(Number(req.query.limit) || 100, 1), 500);
    const skip = Math.max(Number(req.query.skip) || 0, 0);
    // Filtro opcional: ?fuente=manual -> solo lo dibujado a mano en el mapa (los datos base no traen ese campo).
    const filtro = typeof req.query.fuente === 'string' ? { fuente: req.query.fuente } : {};
    const [items, total] = await Promise.all([col().find(filtro).skip(skip).limit(limit).toArray(), col().countDocuments(filtro)]);
    res.json({ total, limit, skip, items });
  }));

  r.get('/:id', wrap(async (req, res) => {
    const doc = await col().findOne({ _id: req.params.id });
    if (!doc) throw httpError(404, `No existe ${collection}/${req.params.id}`);
    res.json(doc);
  }));

  r.post('/', wrap(async (req, res) => {
    if (!isObj(req.body)) throw httpError(400, 'El cuerpo debe ser un objeto JSON.');
    const doc = normalize({ ...req.body });
    if (!doc._id) doc._id = `${prefix}-${randomBytes(4).toString('hex').toUpperCase()}`;
    doc.audit = { ...(doc.audit || {}), created_at: new Date().toISOString() };
    await validate(doc);
    try {
      await col().insertOne(doc);
    } catch (e) {
      if (e.code === 11000) throw httpError(409, `Ya existe ${collection}/${doc._id}`);
      throw e;
    }
    res.status(201).location(`${req.baseUrl}/${doc._id}`).json(doc);
  }));

  r.put('/:id', wrap(async (req, res) => {
    if (!isObj(req.body)) throw httpError(400, 'El cuerpo debe ser un objeto JSON.');
    const doc = normalize({ ...req.body, _id: req.params.id });
    await validate(doc);
    const out = await col().replaceOne({ _id: req.params.id }, doc); // sin upsert: si no existe, 404
    if (!out.matchedCount) throw httpError(404, `No existe ${collection}/${req.params.id}`);
    res.json(doc);
  }));

  r.patch('/:id', wrap(async (req, res) => {
    if (!isObj(req.body)) throw httpError(400, 'El cuerpo debe ser un objeto JSON.');
    const current = await col().findOne({ _id: req.params.id });
    if (!current) throw httpError(404, `No existe ${collection}/${req.params.id}`);
    const doc = normalize({ ...current, ...req.body, _id: req.params.id });
    await validate(doc);
    await col().replaceOne({ _id: req.params.id }, doc);
    res.json(doc);
  }));

  r.delete('/:id', wrap(async (req, res) => {
    await beforeDelete(req.params.id);
    const out = await col().deleteOne({ _id: req.params.id });
    if (!out.deletedCount) throw httpError(404, `No existe ${collection}/${req.params.id}`);
    res.status(204).end();
  }));

  return r;
}
