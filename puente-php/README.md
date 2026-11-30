# Puente PHP -> motor Python

Archivos: `conectar_python.php` (este puente) y `requirements.txt` (librerías del motor).
El motor (`motor_areo.py`) lo da tu compañero; ponlo en su propia carpeta.

## Arranque (una terminal por cada cosa)
1. MongoDB corriendo.
2. Backend Node:     `cd backend && npm run dev`                      -> http://localhost:8000
3. Motor Python:     `pip install -r requirements.txt` y `python motor_areo.py` -> http://127.0.0.1:5000
4. Puente PHP:       `cd puente-php && php -S localhost:8080`         -> http://localhost:8080/conectar_python.php
5. Frontend:         `cd src && npx serve .`                          -> http://localhost:3000

La extensión curl de PHP es opcional: si no está o no carga, el puente usa streams nativos (necesita `allow_url_fopen=On`, que viene activado por defecto).
