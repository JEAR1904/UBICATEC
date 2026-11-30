// Capa de acceso a datos: todas las consultas SQL de la API están aquí.
import db from '../db.js';
import { crearEnrutador } from './enrutador.js';

// Grafo de andadores: se arma una vez al arrancar el servidor.
const calcularRuta = crearEnrutador(
  db.prepare('SELECT linea FROM andador').all().map((f) => JSON.parse(f.linea).coordinates),
);

export const normalizar = (texto = '') =>
  texto.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

const aEspacio = (fila) => fila && { ...fila, edificio: fila.edificio_id };

export function edificios() {
  const filas = db.prepare('SELECT * FROM edificio ORDER BY clave').all();
  return {
    type: 'FeatureCollection',
    features: filas.map(({ poligono, puerta, ...props }) => ({
      type: 'Feature',
      properties: props,
      geometry: JSON.parse(poligono),
    })),
  };
}

export function espacios({ categoria } = {}) {
  const filas = categoria
    ? db.prepare('SELECT * FROM espacio WHERE categoria = ? ORDER BY nombre').all(categoria)
    : db.prepare('SELECT * FROM espacio ORDER BY nombre').all();
  return filas.map(aEspacio);
}

export function espacio(id) {
  return aEspacio(
    db
      .prepare(
        `SELECT e.*, ed.nombre AS edificio_nombre
         FROM espacio e JOIN edificio ed ON ed.id = e.edificio_id
         WHERE e.id = ?`,
      )
      .get(id),
  ) || null;
}

export function origenes() {
  // en el mismo orden que datos/origenes.json
  return db.prepare('SELECT * FROM origen ORDER BY rowid').all();
}

export function ruta(espacioId, origenId = 'principal') {
  const fila = db
    .prepare('SELECT * FROM ruta WHERE espacio_id = ? AND origen_id = ?')
    .get(espacioId, origenId);
  if (!fila) return rutaPorAndadores(espacioId, origenId) || rutaDirecta(espacioId, origenId);
  return {
    type: 'Feature',
    properties: { id: fila.id, origen: fila.origen_id, destino: fila.espacio_id, indicaciones: fila.indicaciones },
    geometry: JSON.parse(fila.linea),
  };
}

// Qué departamento corresponde a cada carrera (para mostrar solo los docentes de la carrera del alumno).
const DEPARTAMENTO_POR_CARRERA = {
  'Ingeniería en Sistemas Computacionales': 'Sistemas y Computación',
  'Ingeniería Informática': 'Sistemas y Computación',
  'Ingeniería en Tecnologías de la Información y Comunicaciones': 'Sistemas y Computación',
  'Ingeniería Industrial': 'Ingeniería Industrial',
  'Ingeniería Bioquímica': 'Ingeniería Bioquímica',
  'Ingeniería Mecatrónica': 'Ingeniería Mecatrónica',
  'Ingeniería Eléctrica': 'Ingeniería Eléctrica',
  'Ingeniería en Gestión Empresarial': 'Ciencias Económico-Administrativas',
};

// Departamentos que ve cualquier alumno, sin importar su carrera (personal administrativo).
const DEPARTAMENTOS_PARA_TODOS = ['Ciencias Económico-Administrativas'];

// Departamentos de docentes que puede ver un alumno según su carrera.
export function departamentosVisibles(carrera) {
  const propio = DEPARTAMENTO_POR_CARRERA[carrera];
  return [...new Set([propio, ...DEPARTAMENTOS_PARA_TODOS].filter(Boolean))];
}

// RNF-03: solo se consulta la vista docente_publico (docentes autorizados).
// departamentos: si se indica, solo se devuelven docentes de esos departamentos.
export function docentes({ q, departamentos } = {}) {
  const lista = db
    .prepare(
      `SELECT d.*, e.nombre AS espacio_nombre
       FROM docente_publico d LEFT JOIN espacio e ON e.id = d.espacio_id
       ORDER BY d.nombre`,
    )
    .all();
  const horarios = db.prepare(
    'SELECT dia, hora_inicio AS inicio, hora_fin AS fin FROM horario_atencion WHERE docente_id = ?',
  );
  const n = normalizar(q);
  return lista
    .filter((d) => !departamentos || departamentos.includes(d.departamento))
    .filter((d) => !n || normalizar(d.nombre).includes(n) || normalizar(d.departamento).includes(n))
    .map((d) => ({ ...d, espacio: d.espacio_id, horario: horarios.all(d.id) }));
}

// RF-03: sin distinguir acentos ni mayúsculas.
export function buscar(q, { departamentos } = {}) {
  const n = normalizar(q);
  if (!n) return { espacios: [], docentes: [] };
  const lugares = espacios().filter(
    (e) => normalizar(e.nombre).includes(n) || normalizar(e.clave).includes(n),
  );
  return { espacios: lugares, docentes: docentes({ q, departamentos }) };
}


// Modulo academico: autenticacion y horarios.

export function usuarioPorControl(numeroControl) {
  return db.prepare(`
    SELECT id, alumno_id, nombre_usuario, password_hash, activo
    FROM usuario
    WHERE nombre_usuario = ?
  `).get(numeroControl) || null;
}

export function perfilAlumno(alumnoId) {
  return db.prepare(`
    SELECT id, numero_control, nombre, carrera, semestre
    FROM alumno
    WHERE id = ?
  `).get(alumnoId) || null;
}

export function horarioAlumno(alumnoId) {
  return db.prepare(`
    SELECT
      h.id,
      m.nombre AS materia,
      h.dia,
      h.hora_inicio AS inicio,
      h.hora_fin AS fin,
      h.aula,
      e.id AS espacio_id,
      e.edificio_id AS edificio_id,
      e.nombre AS espacio_nombre
    FROM horario_clase h
    JOIN materia m ON m.id = h.materia_id
    LEFT JOIN espacio e ON e.clave = h.aula
    WHERE h.alumno_id = ?
    ORDER BY
      CASE h.dia
        WHEN 'lunes' THEN 1
        WHEN 'martes' THEN 2
        WHEN 'miercoles' THEN 3
        WHEN 'jueves' THEN 4
        WHEN 'viernes' THEN 5
        WHEN 'sabado' THEN 6
      END,
      h.hora_inicio
  `).all(alumnoId);
}

// " (Planta alta)" o nada si el lugar no tiene planta registrada.
const conPlanta = (e) => (e.planta ? ` (${e.planta})` : '');

// Un origen puede ser una entrada (tabla origen) o un edificio ("edif-a"):
// para un edificio se usa el centro de su contorno, que el enrutador pega
// al pasillo más cercano.
function buscarOrigen(origenId) {
  const entrada = db.prepare('SELECT * FROM origen WHERE id = ?').get(origenId);
  if (entrada) return entrada;
  const edificio = db.prepare('SELECT id, nombre, poligono, puerta FROM edificio WHERE id = ?').get(origenId);
  if (!edificio) return null;
  if (edificio.puerta) {
    const [lng, lat] = JSON.parse(edificio.puerta);
    return { id: edificio.id, nombre: edificio.nombre, lng, lat, edificio: true };
  }
  const anillo = JSON.parse(edificio.poligono).coordinates[0].slice(0, -1);
  const lng = anillo.reduce((s, c) => s + c[0], 0) / anillo.length;
  const lat = anillo.reduce((s, c) => s + c[1], 0) / anillo.length;
  return { id: edificio.id, nombre: edificio.nombre, lng, lat, edificio: true };
}

// Ruta calculada siguiendo los andadores (camino más corto).
function rutaPorAndadores(espacioId, origenId) {
  const destino = db.prepare('SELECT * FROM espacio WHERE id = ?').get(espacioId);
  const origen = buscarOrigen(origenId);
  if (!destino || !origen) return null;
  if (origen.edificio && origen.id === destino.edificio_id) {
    return {
      type: 'Feature',
      properties: {
        id: `mismo-${origen.id}-${destino.id}`,
        origen: origen.id,
        destino: destino.id,
        metros: 0,
        indicaciones: `Ya estás en ${origen.nombre}: ${destino.nombre} está en este mismo edificio` +
          `${conPlanta(destino)}.`,
      },
      geometry: { type: 'Point', coordinates: [destino.lng, destino.lat] },
    };
  }
  // Si el edificio tiene puerta registrada, la ruta llega a la puerta y de ahí al lugar.
  const fila = db.prepare('SELECT puerta FROM edificio WHERE id = ?').get(destino.edificio_id);
  const puerta = fila?.puerta && JSON.parse(fila.puerta);
  const r = calcularRuta([origen.lng, origen.lat], puerta || [destino.lng, destino.lat]);
  if (!r) return null;
  if (puerta) {
    const ultimo = [destino.lng, destino.lat];
    r.metros += Math.hypot((ultimo[0] - puerta[0]) * 101000, (ultimo[1] - puerta[1]) * 110540);
    r.coordenadas.push(ultimo);
  }
  const minutos = Math.max(1, Math.round(r.metros / 1.3 / 60)); // caminando a ~1.3 m/s
  return {
    type: 'Feature',
    properties: {
      id: `andadores-${origen.id}-${destino.id}`,
      origen: origen.id,
      destino: destino.id,
      metros: Math.round(r.metros),
      indicaciones: `Desde ${origen.nombre} sigue la línea por los andadores hasta ${destino.nombre}` +
        `${conPlanta(destino)}. Unos ${Math.round(r.metros)} m, ${minutos} min caminando.`,
    },
    geometry: { type: 'LineString', coordinates: r.coordenadas },
  };
}

// Si no hay andadores dibujados, se traza una línea directa (aproximada)
// para que cualquier aula tenga al menos una indicación visual.
function rutaDirecta(espacioId, origenId) {
  const destino = db.prepare('SELECT * FROM espacio WHERE id = ?').get(espacioId);
  const origen = buscarOrigen(origenId);
  if (!destino || !origen) return null;
  return {
    type: 'Feature',
    properties: {
      id: `directa-${origen.id}-${destino.id}`,
      origen: origen.id,
      destino: destino.id,
      aproximada: true,
      indicaciones: `Desde ${origen.nombre}, dirígete a ${destino.nombre}${conPlanta(destino)}. ` +
        'Línea directa aproximada: todavía no hay un camino dibujado para esta ruta.',
    },
    geometry: { type: 'LineString', coordinates: [[origen.lng, origen.lat], [destino.lng, destino.lat]] },
  };
}
