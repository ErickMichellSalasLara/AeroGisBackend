// Utilidades HTTP compartidas.
export const httpError = (status, message) => Object.assign(new Error(message), { status });

// Envuelve un handler async para que cualquier error llegue al manejador de errores de Express.
export const wrap = (fn) => (req, res, next) => fn(req, res).catch(next);
