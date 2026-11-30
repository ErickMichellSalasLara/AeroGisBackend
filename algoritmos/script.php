<?php
header('Content-Type: application/json; charset=utf-8');

$rawBody = file_get_contents('php://input');
$input = json_decode($rawBody, true);
if (!is_array($input)) {
    $input = [];
}

// Parámetros de consulta (puedes recibirlos vía POST JSON o GET)
$origenInput  = $input['origen']  ?? ($_GET['origen']  ?? 'WPT-VOR-MEX');
$destinoInput = $input['destino'] ?? ($_GET['destino'] ?? 'WPT-VOR-GDL');
$vueloIdInput = $input['vuelo_id'] ?? ($_GET['vuelo_id'] ?? null);
$kVecinos     = filter_var($input['k_vecinos'] ?? ($_GET['k_vecinos'] ?? 2), FILTER_VALIDATE_INT);
$tolerancia   = filter_var($input['tolerancia'] ?? ($_GET['tolerancia'] ?? 0.0005), FILTER_VALIDATE_FLOAT);

$origen  = preg_replace('/[^a-zA-Z0-9_-]/', '', (string)$origenInput);
$destino = preg_replace('/[^a-zA-Z0-9_-]/', '', (string)$destinoInput);
$vueloId = $vueloIdInput ? preg_replace('/[^a-zA-Z0-9_-]/', '', (string)$vueloIdInput) : null;

if ($origen === '' || $destino === '') {
    http_response_code(400);
    echo json_encode(["ok" => false, "error" => "Origen y destino son obligatorios."]);
    exit;
}

if ($kVecinos === false || $kVecinos < 1 || $kVecinos > 50) {
    $kVecinos = 2;
}
if ($tolerancia === false || $tolerancia < 0) {
    $tolerancia = 0.0005;
}

// Cargar colecciones desde archivos JSON (o reemplazar por consulta a tu BD)
function cargarJsonDb(string $rutaArchivo): array {
    if (!is_file($rutaArchivo)) {
        return [];
    }
    $contenido = file_get_contents($rutaArchivo);
    $datos = json_decode($contenido, true);
    return is_array($datos) ? $datos : [];
}

$dirDb = __DIR__;
$waypoints  = cargarJsonDb($dirDb . '/aero_gis.waypoints.json');
$geocercas  = cargarJsonDb($dirDb . '/aero_gis.geocercas.json');
$rutas      = cargarJsonDb($dirDb . '/aero_gis.rutas.json');
$trayectorias = cargarJsonDb($dirDb . '/aero_gis.trayectorias.json');

$trayectoriaCoords = [];
if ($vueloId !== null && $vueloId !== '') {
    foreach ($trayectorias as $tr) {
        if (($tr['vuelo_id'] ?? '') === $vueloId && isset($tr['ubicacion']['coordinates'])) {
            $trayectoriaCoords[] = $tr['ubicacion']['coordinates'];
        }
    }
}

$payloadJson = json_encode([
    "origen" => $origen,
    "destino" => $destino,
    "k_vecinos" => $kVecinos,
    "tolerancia" => $tolerancia,
    "waypoints" => $waypoints,
    "geocercas" => $geocercas,
    "rutas" => $rutas,
    "trayectoria_coords" => $trayectoriaCoords,
]);

$ch = curl_init('http://127.0.0.1:5000/api/procesar-ruta');
curl_setopt($ch, CURLOPT_POST, true);
curl_setopt($ch, CURLOPT_POSTFIELDS, $payloadJson);
curl_setopt($ch, CURLOPT_HTTPHEADER, ['Content-Type: application/json']);
curl_setopt($ch, CURLOPT_RETURNTRANSFER, true);
curl_setopt($ch, CURLOPT_TIMEOUT_MS, 2000);

$inicioMs = microtime(true);
$respuestaRaw = curl_exec($ch);
$latenciaPuenteMs = round((microtime(true) - $inicioMs) * 1000, 2);

if ($respuestaRaw === false) {
    $errorMsg = curl_error($ch);
    curl_close($ch);
    http_response_code(502);
    echo json_encode([
        "ok" => false,
        "error" => "No se pudo conectar con Python: " . $errorMsg,
        "latencia_puente_ms" => $latenciaPuenteMs,
    ]);
    exit;
}

$statusCode = curl_getinfo($ch, CURLINFO_HTTP_CODE);
curl_close($ch);

$dataRespuesta = json_decode($respuestaRaw, true);
if (!is_array($dataRespuesta)) {
    http_response_code(500);
    echo json_encode(["ok" => false, "error" => "Respuesta JSON inválida desde Python."]);
    exit;
}

$dataRespuesta["latencia_puente_ms"] = $latenciaPuenteMs;
http_response_code($statusCode ?: 200);
echo json_encode($dataRespuesta, JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE);