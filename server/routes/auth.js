import { Router } from 'express';
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import * as repo from '../data/repositorio.js';

const router = Router();
const sesiones = new Map();
const DURACION = 8 * 60 * 60 * 1000;
const COOKIE = 'ubicatec_session';

function obtenerToken(req) {
  const cookies = (req.headers.cookie || '').split(';');
  const cookie = cookies
    .map(c => c.trim())
    .find(c => c.startsWith(COOKIE + '='));

  return cookie ? cookie.slice(COOKIE.length + 1) : null;
}

function verificarPassword(password, almacenado) {
  const [salt, hash] = almacenado.split(':');
  const esperado = Buffer.from(hash, 'hex');
  const recibido = scryptSync(password, salt, 64);

  return esperado.length === recibido.length &&
    timingSafeEqual(esperado, recibido);
}

function autenticar(req, res, next) {
  const token = obtenerToken(req);
  const sesion = sesiones.get(token);

  if (!sesion || sesion.expira <= Date.now()) {
    sesiones.delete(token);
    return res.status(401).json({
      error: 'Debes iniciar sesión'
    });
  }

  req.alumnoId = sesion.alumnoId;
  next();
}

// "Mi horario" solo es para alumnos; un visitante no tiene horario.
function soloAlumnos(req, res, next) {
  if (!req.alumnoId) return res.status(403).json({ error: 'Inicia sesión como alumno para ver tu horario' });
  next();
}

// Devuelve el id del alumno con sesión activa, o null si es visitante o no hay sesión.
export function alumnoDeSesion(req) {
  const sesion = sesiones.get(obtenerToken(req));
  if (!sesion || sesion.expira <= Date.now()) return null;
  return sesion.alumnoId || null;
}

// Los datos de docentes son sensibles: solo los ven alumnos con sesión iniciada.
export function soloAlumnosConSesion(req, res, next) {
  if (!alumnoDeSesion(req)) {
    return res.status(403).json({ error: 'Inicia sesión como alumno para ver a los docentes' });
  }
  next();
}

function crearSesion(res, req, alumnoId) {
  const token = randomBytes(32).toString('hex');
  sesiones.set(token, { alumnoId, expira: Date.now() + DURACION });
  res.cookie(COOKIE, token, {
    httpOnly: true,
    sameSite: 'strict',
    secure: req.secure,
    maxAge: DURACION,
    path: '/'
  });
}

function limpiarSesionesVencidas() {
  for (const [clave, sesion] of sesiones) {
    if (sesion.expira <= Date.now()) sesiones.delete(clave);
  }
}

router.use((_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

router.post('/login', (req, res) => {
  const { numero_control, password } = req.body || {};

  if (
    typeof numero_control !== 'string' ||
    typeof password !== 'string' ||
    !numero_control.trim() ||
    !password ||
    password.length > 128
  ) {
    return res.status(400).json({
      error: 'Ingresa tu número de control y contraseña'
    });
  }

  const usuario = repo.usuarioPorControl(
    numero_control.trim()
  );

  if (
    !usuario ||
    !usuario.activo ||
    !verificarPassword(password, usuario.password_hash)
  ) {
    return res.status(401).json({
      error: 'Número de control o contraseña incorrectos'
    });
  }

  limpiarSesionesVencidas();
  sesiones.delete(obtenerToken(req));
  crearSesion(res, req, usuario.alumno_id);

  return res.json({
    mensaje: 'Sesión iniciada',
    alumno: repo.perfilAlumno(usuario.alumno_id)
  });
});

// Entrar sin cuenta: ve el mapa y los lugares, pero no "Mi horario" ni los docentes.
router.post('/visitante', (req, res) => {
  limpiarSesionesVencidas();
  sesiones.delete(obtenerToken(req));
  crearSesion(res, req, null);
  res.json({ mensaje: 'Sesión de visitante iniciada' });
});

router.get('/perfil', autenticar, (req, res) => {
  if (!req.alumnoId) return res.json({ visitante: true });
  res.json(repo.perfilAlumno(req.alumnoId));
});

router.get('/horario', autenticar, soloAlumnos, (req, res) => {
  res.json(repo.horarioAlumno(req.alumnoId));
});

router.post('/logout', (req, res) => {
  sesiones.delete(obtenerToken(req));
  res.clearCookie(COOKIE, {
    httpOnly: true,
    sameSite: 'strict',
    secure: req.secure,
    path: '/'
  });

  res.json({ mensaje: 'Sesión cerrada' });
});

export function protegerPagina(req, res, next) {
  const token = obtenerToken(req);
  const sesion = sesiones.get(token);

  res.set('Cache-Control', 'no-store');

  if (!sesion || sesion.expira <= Date.now()) {
    sesiones.delete(token);
    return res.redirect('/login.html');
  }

  next();
}

export default router;