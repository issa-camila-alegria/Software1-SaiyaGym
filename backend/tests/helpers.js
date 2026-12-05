// Funciones de apoyo de las pruebas. Cada prueba prepara sus propios datos
// (sembrarPersona, sembrarRutina, sembrarMembresia...) sobre la base saiyagym_test.
import bcrypt from "bcryptjs";
import { pool } from "../src/config/db.js";

const TABLAS = {
  administrador: "administradores",
  entrenador: "entrenadores",
  usuario: "usuarios",
};

let contador = 0;

/** Vacía todas las tablas y reinicia los contadores (se llama antes de cada prueba). */
export async function limpiar() {
  await pool.query(
    `TRUNCATE alertas_membresia, membresia_periodos, membresias, asistencias, pagos,
              obligaciones, asignaciones_rutina, rutina_ejercicios, rutinas,
              administradores, entrenadores, usuarios, personas RESTART IDENTITY CASCADE`
  );
  contador = 0;
}

export async function cerrar() {
  await pool.end();
}

/** Crea una persona con su subtipo. Devuelve { id, nombre, documento, rol, estado }. */
export async function sembrarPersona(rol = "usuario", { contrasena = null, estado = "Activo", nombre } = {}) {
  contador += 1;
  const documento = `${{ administrador: "A", entrenador: "E", usuario: "U" }[rol]}${String(contador).padStart(7, "0")}`;
  const hash = contrasena ? await bcrypt.hash(contrasena, 4) : null;
  const { rows } = await pool.query(
    `INSERT INTO personas (nombre, documento, telefono, correo, rol, estado, contrasena_hash)
     VALUES ($1,$2,'3001234567',$3,$4,$5,$6)
     RETURNING id, nombre, documento, rol, estado`,
    [nombre ?? `Persona ${rol} ${contador}`, documento, `p${contador}@saiyagym.test`, rol, estado, hash]
  );
  await pool.query(`INSERT INTO ${TABLAS[rol]} (persona_id) VALUES ($1)`, [rows[0].id]);
  return rows[0];
}

export async function sembrarRutina(entrenador, { nombre = "Rutina base", estado = "Activa" } = {}) {
  const { rows } = await pool.query(
    `INSERT INTO rutinas (nombre, objetivo, entrenador_id, estado) VALUES ($1,'Objetivo de prueba',$2,$3) RETURNING id, nombre`,
    [nombre, entrenador.id, estado]
  );
  await pool.query(
    `INSERT INTO rutina_ejercicios (rutina_id, orden, nombre, series, repeticiones) VALUES ($1,1,'Sentadilla',3,12)`,
    [rows[0].id]
  );
  return rows[0];
}

/** Membresía con fechas relativas a hoy (en la hora del gimnasio): inicio y fin en días. */
export async function sembrarMembresia(usuario, admin, { tipo = "Mensual", inicio = -10, fin = 20, valor = 80000 } = {}) {
  const { rows } = await pool.query(
    `INSERT INTO membresias (usuario_id, tipo, fecha_inicio, fecha_fin, valor)
     VALUES ($1,$2,CURRENT_DATE + $3::int, CURRENT_DATE + $4::int,$5) RETURNING id`,
    [usuario.id, tipo, inicio, fin, valor]
  );
  await pool.query(
    `INSERT INTO membresia_periodos (membresia_id, origen, tipo, fecha_inicio, fecha_fin, valor, registrado_por)
     VALUES ($1,'Registro',$2,CURRENT_DATE + $3::int, CURRENT_DATE + $4::int,$5,$6)`,
    [rows[0].id, tipo, inicio, fin, valor, admin.id]
  );
  return rows[0];
}

export async function sembrarCobro(usuario, { concepto = "Mensualidad", periodo = "2026-10", valor = 80000, estado = "Pendiente" } = {}) {
  const { rows } = await pool.query(
    `INSERT INTO obligaciones (usuario_id, concepto, periodo, valor, estado) VALUES ($1,$2,$3,$4,$5) RETURNING id`,
    [usuario.id, concepto, periodo, valor, estado]
  );
  return rows[0];
}

/** Asistencias en días relativos a hoy (0 = hoy, -1 = ayer...). */
export async function sembrarAsistencias(usuario, desplazamientos) {
  for (const d of desplazamientos) {
    await pool.query(`INSERT INTO asistencias (usuario_id, fecha) VALUES ($1, CURRENT_DATE + $2::int)`, [usuario.id, d]);
  }
}

/** Ejecuta una función async y devuelve el AppError que lanza (o null si no lanza). */
export async function capturar(fn) {
  try {
    await fn();
    return null;
  } catch (e) {
    return e;
  }
}

/** Texto AAAA-MM del mes actual desplazado n meses (hora del gimnasio ≈ servidor). */
export function periodoDesplazado(n) {
  const f = new Date();
  f.setMonth(f.getMonth() + n, 1);
  return `${f.getFullYear()}-${String(f.getMonth() + 1).padStart(2, "0")}`;
}

export function fechaDesplazada(dias) {
  const hoy = Date.parse(`${new Intl.DateTimeFormat("en-CA", { timeZone: "America/Bogota" }).format(new Date())}T00:00:00Z`);
  return new Date(hoy + dias * 86400000).toISOString().slice(0, 10);
}
