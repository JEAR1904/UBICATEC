// Crea db/ubicatec.db desde cero: aplica esquema.sql y carga los datos de /datos.
// Uso: npm run db:crear   (se puede correr las veces que sea, borra y vuelve a crear)
// Usa el SQLite que ya trae Node (node:sqlite): no hay que compilar nada.
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, existsSync } from 'node:fs';
import { randomBytes, scryptSync } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const aqui = path.dirname(fileURLToPath(import.meta.url));
const datos = path.resolve(aqui, '../datos');
const leer = (archivo) => JSON.parse(readFileSync(path.join(datos, archivo), 'utf8'));

const db = new DatabaseSync(path.join(aqui, 'ubicatec.db'));
db.exec(readFileSync(path.join(aqui, 'esquema.sql'), 'utf8'));

const cargar = () => {
  const edificio = db.prepare(
    'INSERT INTO edificio (id, clave, nombre, descripcion, poligono, foto, puerta) VALUES (?, ?, ?, ?, ?, ?, ?)',
  );
  for (const f of leer('edificios.geojson').features) {
    const p = f.properties;
    edificio.run(p.id, p.clave, p.nombre, p.descripcion, JSON.stringify(f.geometry), p.foto,
      p.puerta ? JSON.stringify(p.puerta) : null);
  }

  const espacio = db.prepare(`INSERT INTO espacio
    (id, clave, nombre, categoria, edificio_id, planta, lat, lng, descripcion, foto, video)
    VALUES (@id, @clave, @nombre, @categoria, @edificio, @planta, @lat, @lng, @descripcion, @foto, @video)`);
  for (const e of leer('espacios.json')) espacio.run(e);

  const origen = db.prepare('INSERT INTO origen (id, nombre, lat, lng) VALUES (@id, @nombre, @lat, @lng)');
  for (const o of leer('origenes.json')) origen.run(o);

  const ruta = db.prepare(
    'INSERT INTO ruta (id, origen_id, espacio_id, linea, indicaciones) VALUES (?, ?, ?, ?, ?)',
  );
  for (const f of leer('rutas.geojson').features) {
    const p = f.properties;
    ruta.run(p.id, p.origen, p.destino, JSON.stringify(f.geometry), p.indicaciones);
  }

  const andador = db.prepare('INSERT INTO andador (id, nombre, linea) VALUES (?, ?, ?)');
  if (existsSync(path.join(datos, 'andadores.geojson'))) {
    leer('andadores.geojson').features.forEach((f, i) => {
      const lineas = f.geometry.type === 'MultiLineString' ? f.geometry.coordinates : [f.geometry.coordinates];
      lineas.forEach((coords, k) => {
        andador.run(`andador-${i + 1}-${k + 1}`, f.properties?.nombre ?? null,
          JSON.stringify({ type: 'LineString', coordinates: coords }));
      });
    });
  }

  const docente = db.prepare(`INSERT INTO docente
    (id, nombre, departamento, espacio_id, autorizado, fecha_autorizacion) VALUES (?, ?, ?, ?, ?, ?)`);
  const horario = db.prepare(
    'INSERT INTO horario_atencion (docente_id, dia, hora_inicio, hora_fin) VALUES (?, ?, ?, ?)',
  );
  for (const d of leer('docentes.json')) {
    docente.run(d.id, d.nombre, d.departamento, d.espacio, d.autorizado ? 1 : 0, d.fechaAutorizacion);
    for (const h of d.horario) horario.run(d.id, h.dia, h.inicio, h.fin);
  }

  // Alumnos y horarios de Ambar simulado.
  const archivoAlumnos = path.join(datos, 'alumnos.local.json');

  if (existsSync(archivoAlumnos)) {
    const alumnos = leer('alumnos.local.json');

    const insertarAlumno = db.prepare(`
      INSERT INTO alumno
      (id, numero_control, nombre, carrera, semestre)
      VALUES (?, ?, ?, ?, ?)
    `);

    const insertarUsuario = db.prepare(`
      INSERT INTO usuario
      (id, alumno_id, nombre_usuario, password_hash)
      VALUES (?, ?, ?, ?)
    `);

    const insertarMateria = db.prepare(`
      INSERT OR IGNORE INTO materia (id, nombre)
      VALUES (?, ?)
    `);

    const insertarClase = db.prepare(`
      INSERT INTO horario_clase
      (alumno_id, materia_id, dia, hora_inicio, hora_fin, aula)
      VALUES (?, ?, ?, ?, ?, ?)
    `);

    // Cada aula del horario debe existir en espacios.json (llave foránea a espacio.clave).
    const existeAula = db.prepare('SELECT 1 FROM espacio WHERE clave = ?');
    const faltantes = new Set(
      alumnos.flatMap(a => a.horario.map(h => h.aula)).filter(aula => !existeAula.get(aula))
    );
    if (faltantes.size) {
      throw new Error(
        'Estas aulas del horario no existen en datos/espacios.json: ' +
        [...faltantes].join(', ') + '. Agrégalas con su clave para poder ubicarlas en el mapa.'
      );
    }

    for (const a of alumnos) {
      insertarAlumno.run(
        a.id,
        a.numero_control,
        a.nombre,
        a.carrera,
        a.semestre
      );

      const salt = randomBytes(16).toString('hex');
      const hash = scryptSync('password', salt, 64).toString('hex');

      insertarUsuario.run(
        'usuario-' + a.id,
        a.id,
        a.numero_control,
        salt + ':' + hash
      );

      for (const h of a.horario) {
        const materiaId = h.materia
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-');

        insertarMateria.run(materiaId, h.materia);

        for (const dia of h.dias) {
          insertarClase.run(
            a.id,
            materiaId,
            dia,
            h.inicio,
            h.fin,
            h.aula
          );
        }
      }
    }
  }
};

db.exec('BEGIN');
try {
  cargar();
  db.exec('COMMIT');
} catch (error) {
  db.exec('ROLLBACK');
  db.close();
  console.error(error.message);
  process.exit(1);
}
const cuenta = (t) => db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n;
console.log(
  `Base creada: ${cuenta('edificio')} edificios, ${cuenta('espacio')} espacios, ` +
    `${cuenta('ruta')} rutas, ${cuenta('andador')} andadores, ${cuenta('docente')} docentes.`,
);
console.log(
  `Modulo academico: ${cuenta('alumno')} alumnos, ` +
  `${cuenta('usuario')} usuarios, ` +
  `${cuenta('materia')} materias y ` +
  `${cuenta('horario_clase')} clases semanales.`
);
db.close();
