import { Router } from 'express';
import * as repo from '../data/repositorio.js';
import { alumnoDeSesion, soloAlumnosConSesion } from './auth.js';

const router = Router();

router.get('/edificios', (_req, res) => res.json(repo.edificios()));

router.get('/espacios', (req, res) => res.json(repo.espacios({ categoria: req.query.categoria })));

router.get('/espacios/:id', (req, res) => {
  const e = repo.espacio(req.params.id);
  return e ? res.json(e) : res.status(404).json({ error: 'Espacio no encontrado' });
});

router.get('/espacios/:id/ruta', (req, res) => {
  const r = repo.ruta(req.params.id, req.query.origen);
  return r ? res.json(r) : res.status(404).json({ error: 'Ruta no disponible' });
});

router.get('/origenes', (_req, res) => res.json(repo.origenes()));

// Departamentos que puede ver el alumno con sesión; null si es visitante.
function departamentosDelAlumno(req) {
  const alumnoId = alumnoDeSesion(req);
  if (!alumnoId) return null;
  const alumno = repo.perfilAlumno(alumnoId);
  return alumno ? repo.departamentosVisibles(alumno.carrera) : [];
}

router.get('/buscar', (req, res) => {
  const departamentos = departamentosDelAlumno(req);
  const resultado = repo.buscar(req.query.q || '', { departamentos: departamentos || [] });
  // Un visitante no recibe docentes en la búsqueda general.
  if (!departamentos) resultado.docentes = [];
  res.json(resultado);
});

// Cada alumno ve los docentes de su carrera y los administrativos.
router.get('/docentes', soloAlumnosConSesion, (req, res) =>
  res.json(repo.docentes({ q: req.query.q, departamentos: departamentosDelAlumno(req) })),
);

export default router;
