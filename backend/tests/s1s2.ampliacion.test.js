import { describe, it, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { pool } from "../src/config/db.js";
import * as usuarios from "../src/services/usuarios.service.js";
import * as auth from "../src/services/auth.service.js";
import * as rutinas from "../src/services/rutinas.service.js";
import * as asig from "../src/services/asignaciones.service.js";
import { AppError, leerId } from "../src/utils/AppError.js";
import { formatearFecha } from "../src/utils/fechas.js";
import { limpiar, cerrar, sembrarPersona, sembrarRutina, capturar } from "./helpers.js";

let admin;
beforeEach(async () => {
  await limpiar();
  admin = await sembrarPersona("administrador");
});
after(cerrar);

const nuevo = (extra = {}) => ({
  nombre: "Ana María Pérez", documento: "1061000111", telefono: "+57 300 123 4567",
  correo: "ana@correo.com", rol: "usuario", contrasena: "Clave1234", ...extra,
});
const ejercicio = (extra = {}) => ({ nombre: "Press banca", series: 4, repeticiones: 10, ...extra });
const rutina = (extra = {}) => ({ nombre: "Fuerza A", objetivo: "Ganar fuerza", ejercicios: [ejercicio()], ...extra });

describe("Sprint 1 · usuarios (ampliación)", () => {
  it("N1-01 registra un usuario y normaliza documento (mayúsculas) y correo (minúsculas)", async () => {
    const r = await usuarios.registrar(nuevo({ documento: "ab123456", correo: "ANA@Correo.com" }));
    assert.equal(r.documento, "AB123456");
    assert.equal(r.correo, "ana@correo.com");
  });
  it("N1-02 el hash de la contraseña no sale en la respuesta", async () => {
    const r = await usuarios.registrar(nuevo());
    assert.equal("contrasena_hash" in r, false);
    assert.equal("contrasena" in r, false);
  });
  it("N1-03 faltan todos los campos -> DATOS_INCOMPLETOS con la lista de campos", async () => {
    const e = await capturar(() => usuarios.registrar({}));
    assert.equal(e.codigo, "DATOS_INCOMPLETOS");
    assert.ok(e.campos.includes("contrasena") && e.campos.includes("nombre"));
  });
  it("N1-04 nombre de solo espacios cuenta como vacío", async () => {
    const e = await capturar(() => usuarios.registrar(nuevo({ nombre: "     " })));
    assert.equal(e.codigo, "DATOS_INCOMPLETOS");
  });
  it("N1-05 nombre de 121 caracteres se rechaza y de 120 se acepta", async () => {
    const e = await capturar(() => usuarios.registrar(nuevo({ nombre: "a".repeat(121) })));
    assert.equal(e.codigo, "DATOS_INVALIDOS");
    const r = await usuarios.registrar(nuevo({ nombre: "a".repeat(120) }));
    assert.ok(r.id);
  });
  it("N1-06 documento inválido: corto, largo, con espacios o símbolos", async () => {
    for (const malo of ["123", "1".repeat(21), "12 345 678", "12-345-678", "12345678;"]) {
      const e = await capturar(() => usuarios.registrar(nuevo({ documento: malo })));
      assert.equal(e?.codigo, "DATOS_INVALIDOS", malo);
    }
  });
  it("N1-07 límites del documento: 4 y 20 caracteres se aceptan", async () => {
    await usuarios.registrar(nuevo({ documento: "1234", correo: "a@a.co" }));
    await usuarios.registrar(nuevo({ documento: "1".repeat(20), correo: "b@a.co" }));
    const { rows } = await pool.query("SELECT count(*)::int n FROM usuarios");
    assert.equal(rows[0].n, 2);
  });
  it("N1-08 teléfono inválido: letras, muy corto, muy largo", async () => {
    for (const malo of ["abc1234567", "123456", "1".repeat(21)]) {
      const e = await capturar(() => usuarios.registrar(nuevo({ telefono: malo })));
      assert.equal(e?.codigo, "DATOS_INVALIDOS", malo);
    }
  });
  it("N1-09 correo inválido: sin @, sin dominio, con espacios", async () => {
    for (const malo of ["ana", "ana@", "ana@correo", "a na@correo.com"]) {
      const e = await capturar(() => usuarios.registrar(nuevo({ correo: malo })));
      assert.equal(e?.codigo, "DATOS_INVALIDOS", malo);
    }
  });
  it("N1-10 contraseña débil: sin número, sin letra, corta o de 73 caracteres", async () => {
    for (const mala of ["abcdefgh", "12345678", "Ab1", "a1".repeat(37)]) {
      const e = await capturar(() => usuarios.registrar(nuevo({ contrasena: mala })));
      assert.equal(e?.codigo, "DATOS_INVALIDOS", mala.length + " car.");
    }
  });
  it("N1-11 rol inexistente -> DATOS_INVALIDOS", async () => {
    const e = await capturar(() => usuarios.registrar(nuevo({ rol: "superadmin" })));
    assert.equal(e.codigo, "DATOS_INVALIDOS");
  });
  it("N1-12 sin rol se asigna «usuario» y se guarda en su subtipo", async () => {
    const r = await usuarios.registrar(nuevo({ rol: "" }));
    assert.equal(r.rol, "usuario");
    const { rows } = await pool.query("SELECT 1 FROM usuarios WHERE persona_id=$1", [r.id]);
    assert.equal(rows.length, 1);
  });
  it("N1-13 documento repetido -> USUARIO_DUPLICADO; correo repetido -> CORREO_DUPLICADO", async () => {
    await usuarios.registrar(nuevo());
    const a = await capturar(() => usuarios.registrar(nuevo({ correo: "otro@correo.com" })));
    assert.equal(a.codigo, "USUARIO_DUPLICADO");
    const b = await capturar(() => usuarios.registrar(nuevo({ documento: "999999" })));
    assert.equal(b.codigo, "CORREO_DUPLICADO");
  });
  it("N1-14 inyección SQL en el documento no altera la base", async () => {
    const e = await capturar(() => usuarios.registrar(nuevo({ documento: "1'; DROP TABLE personas;--" })));
    assert.equal(e.codigo, "DATOS_INVALIDOS");
    const { rows } = await pool.query("SELECT count(*)::int n FROM personas");
    assert.equal(rows[0].n, 1);
  });
  it("N1-15 la búsqueda ignora tildes y mayúsculas", async () => {
    await usuarios.registrar(nuevo());
    const r = await usuarios.listar({ buscar: "MARIA perez" });
    assert.equal(r.usuarios.length, 1);
  });
  it("N1-16 búsqueda vacía -> CRITERIO_VACIO; sin resultados -> mensaje", async () => {
    const e = await capturar(() => usuarios.listar({ buscar: "   " }));
    assert.equal(e.codigo, "CRITERIO_VACIO");
    const r = await usuarios.listar({ buscar: "zzzz" });
    assert.match(r.mensaje, /No se encontró/);
  });
  it("N1-17 filtros de rol o estado inválidos -> ROL_INVALIDO / ESTADO_INVALIDO", async () => {
    assert.equal((await capturar(() => usuarios.listar({ rol: "x" }))).codigo, "ROL_INVALIDO");
    assert.equal((await capturar(() => usuarios.listar({ estado: "x" }))).codigo, "ESTADO_INVALIDO");
  });
  it("N1-18 el administrador no puede inactivarse a sí mismo", async () => {
    const e = await capturar(() => usuarios.cambiarEstado(admin.id, { estado: "Inactivo" }, admin));
    assert.equal(e.codigo, "ACCION_NO_PERMITIDA");
  });
  it("N1-19 inactivar y reactivar conserva el registro", async () => {
    const u = await sembrarPersona("usuario");
    const a = await usuarios.cambiarEstado(u.id, { estado: "Inactivo" }, admin);
    assert.equal(a.estado, "Inactivo");
    const b = await usuarios.cambiarEstado(u.id, { estado: "Activo" }, admin);
    assert.equal(b.estado, "Activo");
  });
  it("N1-20 el administrador no puede cambiar su propio rol", async () => {
    const e = await capturar(() => usuarios.actualizar(admin.id, nuevo({ documento: admin.documento, correo: "x@x.co", rol: "usuario", contrasena: "" }), admin));
    assert.equal(e.codigo, "ACCION_NO_PERMITIDA");
  });
  it("N1-21 no se cambia el rol de un entrenador que ya tiene rutinas -> ROL_EN_USO", async () => {
    const t = await sembrarPersona("entrenador");
    await sembrarRutina(t);
    const e = await capturar(() => usuarios.actualizar(t.id, nuevo({ documento: t.documento, correo: "t@x.co", rol: "usuario", contrasena: "" }), admin));
    assert.equal(e.codigo, "ROL_EN_USO");
  });
  it("N1-22 id de usuario inválido o inexistente -> ID_INVALIDO / 404", async () => {
    assert.equal((await capturar(() => usuarios.obtener("abc"))).codigo, "ID_INVALIDO");
    assert.equal((await capturar(() => usuarios.obtener(9999))).estado, 404);
  });
});

describe("Sprint 1 · inicio de sesión (ampliación)", () => {
  it("N1-23 inicia sesión y devuelve token sin contraseña", async () => {
    const p = await sembrarPersona("usuario", { contrasena: "Clave1234" });
    const r = await auth.iniciarSesion({ documento: p.documento, contrasena: "Clave1234" }, "ip1");
    assert.ok(r.token);
    assert.equal(JSON.stringify(r).includes("Clave1234"), false);
  });
  it("N1-24 faltan documento o contraseña -> DATOS_INCOMPLETOS", async () => {
    const e = await capturar(() => auth.iniciarSesion({ documento: "", contrasena: "" }, "ip2"));
    assert.deepEqual(e.campos, ["documento", "contrasena"]);
  });
  it("N1-25 contraseña incorrecta o documento inexistente dan el MISMO mensaje", async () => {
    const p = await sembrarPersona("usuario", { contrasena: "Clave1234" });
    const a = await capturar(() => auth.iniciarSesion({ documento: p.documento, contrasena: "mala1234" }, "ip3"));
    const b = await capturar(() => auth.iniciarSesion({ documento: "NOEXISTE", contrasena: "mala1234" }, "ip3"));
    assert.equal(a.codigo, "CREDENCIALES_INVALIDAS");
    assert.equal(a.message, b.message);
  });
  it("N1-26 usuario inactivo no inicia sesión -> 403", async () => {
    const p = await sembrarPersona("usuario", { contrasena: "Clave1234", estado: "Inactivo" });
    const e = await capturar(() => auth.iniciarSesion({ documento: p.documento, contrasena: "Clave1234" }, "ip4"));
    assert.equal(e.estado, 403);
  });
  it("N1-27 tras 8 fallos se bloquea (429), incluso con la clave correcta", async () => {
    const p = await sembrarPersona("usuario", { contrasena: "Clave1234" });
    for (let i = 0; i < 8; i++) await capturar(() => auth.iniciarSesion({ documento: p.documento, contrasena: "mala1234" }, "ip5"));
    const e = await capturar(() => auth.iniciarSesion({ documento: p.documento, contrasena: "Clave1234" }, "ip5"));
    assert.equal(e.estado, 429);
  });
  it("N1-28 el token válido devuelve al usuario ACTUAL; uno manipulado -> SESION_INVALIDA", async () => {
    const p = await sembrarPersona("usuario", { contrasena: "Clave1234" });
    const { token } = await auth.iniciarSesion({ documento: p.documento, contrasena: "Clave1234" }, "ip6");
    assert.equal((await auth.validarToken(token)).id, p.id);
    const e = await capturar(() => auth.validarToken(token.slice(0, -2) + "xx"));
    assert.equal(e.codigo, "SESION_INVALIDA");
  });
  it("N1-29 si el usuario se inactiva, su token deja de servir de inmediato", async () => {
    const p = await sembrarPersona("usuario", { contrasena: "Clave1234" });
    const { token } = await auth.iniciarSesion({ documento: p.documento, contrasena: "Clave1234" }, "ip7");
    await pool.query("UPDATE personas SET estado='Inactivo' WHERE id=$1", [p.id]);
    const e = await capturar(() => auth.validarToken(token));
    assert.equal(e.codigo, "SESION_INVALIDA");
  });
});

describe("Sprint 2 · rutinas y asignaciones (ampliación)", () => {
  let t;
  beforeEach(async () => { t = await sembrarPersona("entrenador"); });

  it("N2-01 crea una rutina con ejercicios en orden", async () => {
    const r = await rutinas.crear(rutina({ ejercicios: [ejercicio({ nombre: "A" }), ejercicio({ nombre: "B" })] }), t);
    assert.deepEqual(r.ejercicios.map((e) => e.nombre), ["A", "B"]);
  });
  it("N2-02 sin nombre u objetivo -> DATOS_INCOMPLETOS", async () => {
    assert.equal((await capturar(() => rutinas.crear(rutina({ nombre: "" }), t))).codigo, "DATOS_INCOMPLETOS");
    assert.equal((await capturar(() => rutinas.crear(rutina({ objetivo: " " }), t))).codigo, "DATOS_INCOMPLETOS");
  });
  it("N2-03 sin ejercicios -> SIN_EJERCICIOS; con 51 -> DATOS_INVALIDOS; con 50 se acepta", async () => {
    assert.equal((await capturar(() => rutinas.crear(rutina({ ejercicios: [] }), t))).codigo, "SIN_EJERCICIOS");
    assert.equal((await capturar(() => rutinas.crear(rutina({ ejercicios: Array(51).fill(ejercicio()) }), t))).codigo, "DATOS_INVALIDOS");
    assert.ok((await rutinas.crear(rutina({ ejercicios: Array(50).fill(ejercicio()) }), t)).id);
  });
  it("N2-04 series y repeticiones en el límite: 1/20 y 1/200 se aceptan", async () => {
    assert.ok((await rutinas.crear(rutina({ nombre: "min", ejercicios: [ejercicio({ series: 1, repeticiones: 1 })] }), t)).id);
    assert.ok((await rutinas.crear(rutina({ nombre: "max", ejercicios: [ejercicio({ series: 20, repeticiones: 200 })] }), t)).id);
  });
  it("N2-05 series 0 o 21, repeticiones 0 o 201 se rechazan", async () => {
    for (const mal of [{ series: 0 }, { series: 21 }, { repeticiones: 0 }, { repeticiones: 201 }]) {
      const e = await capturar(() => rutinas.crear(rutina({ ejercicios: [ejercicio(mal)] }), t));
      assert.equal(e?.codigo, "DATOS_INVALIDOS", JSON.stringify(mal));
    }
  });
  it("N2-06 series con decimales (10.5) o texto -> mensaje de enteros", async () => {
    for (const mal of [{ series: "10.5" }, { repeticiones: "abc" }]) {
      const e = await capturar(() => rutinas.crear(rutina({ ejercicios: [ejercicio(mal)] }), t));
      assert.equal(e?.estado, 400, JSON.stringify(mal));
    }
  });
  it("N2-07 nombre de rutina repetido -> RUTINA_DUPLICADA", async () => {
    await rutinas.crear(rutina(), t);
    const e = await capturar(() => rutinas.crear(rutina(), t));
    assert.equal(e.codigo, "RUTINA_DUPLICADA");
  });
  it("N2-08 solo el entrenador creador puede modificar su rutina", async () => {
    const otro = await sembrarPersona("entrenador");
    const r = await rutinas.crear(rutina(), t);
    const e = await capturar(() => rutinas.actualizar(r.id, rutina({ objetivo: "Nuevo" }), otro));
    assert.equal(e.estado, 403);
  });
  it("N2-09 actualizar reemplaza los ejercicios", async () => {
    const r = await rutinas.crear(rutina(), t);
    const n = await rutinas.actualizar(r.id, rutina({ ejercicios: [ejercicio({ nombre: "Nuevo" })] }), t);
    assert.deepEqual(n.ejercicios.map((e) => e.nombre), ["Nuevo"]);
  });
  it("N2-10 rutina inexistente -> 404", async () => {
    assert.equal((await capturar(() => rutinas.obtener(9999))).codigo, "RUTINA_NO_ENCONTRADA");
  });
  it("N2-11 asigna una rutina a un usuario activo", async () => {
    const u = await sembrarPersona("usuario");
    const r = await sembrarRutina(t);
    const a = await asig.asignar({ usuario_id: u.id, rutina_id: r.id });
    assert.equal(a.usuario.id, u.id);
  });
  it("N2-12 faltan usuario o rutina -> USUARIO_NO_SELECCIONADO / RUTINA_NO_SELECCIONADA", async () => {
    assert.equal((await capturar(() => asig.asignar({ rutina_id: 1 }))).codigo, "USUARIO_NO_SELECCIONADO");
    assert.equal((await capturar(() => asig.asignar({ usuario_id: 1 }))).codigo, "RUTINA_NO_SELECCIONADA");
  });
  it("N2-13 no se asigna a entrenadores ni a usuarios inactivos", async () => {
    const r = await sembrarRutina(t);
    const i = await sembrarPersona("usuario", { estado: "Inactivo" });
    assert.equal((await capturar(() => asig.asignar({ usuario_id: t.id, rutina_id: r.id }))).codigo, "USUARIO_NO_ELEGIBLE");
    assert.equal((await capturar(() => asig.asignar({ usuario_id: i.id, rutina_id: r.id }))).codigo, "USUARIO_NO_DISPONIBLE");
  });
  it("N2-14 no se asigna una rutina inactiva -> RUTINA_NO_DISPONIBLE", async () => {
    const u = await sembrarPersona("usuario");
    const r = await sembrarRutina(t, { estado: "Inactiva" });
    assert.equal((await capturar(() => asig.asignar({ usuario_id: u.id, rutina_id: r.id }))).codigo, "RUTINA_NO_DISPONIBLE");
  });
  it("N2-15 asignar la misma rutina otra vez -> RUTINA_YA_ASIGNADA", async () => {
    const u = await sembrarPersona("usuario");
    const r = await sembrarRutina(t);
    await asig.asignar({ usuario_id: u.id, rutina_id: r.id });
    assert.equal((await capturar(() => asig.asignar({ usuario_id: u.id, rutina_id: r.id }))).codigo, "RUTINA_YA_ASIGNADA");
  });
  it("N2-16 cambiar de rutina deja una sola asignación vigente", async () => {
    const u = await sembrarPersona("usuario");
    const r1 = await sembrarRutina(t, { nombre: "R1" });
    const r2 = await sembrarRutina(t, { nombre: "R2" });
    await asig.asignar({ usuario_id: u.id, rutina_id: r1.id });
    await asig.asignar({ usuario_id: u.id, rutina_id: r2.id });
    const { rows } = await pool.query("SELECT count(*)::int n FROM asignaciones_rutina WHERE usuario_id=$1 AND vigente", [u.id]);
    assert.equal(rows[0].n, 1);
  });
  it("N2-17 consultar la rutina de un usuario sin asignación -> SIN_RUTINA", async () => {
    const u = await sembrarPersona("usuario");
    assert.equal((await capturar(() => asig.consultarRutinaDeUsuario(u.id))).codigo, "SIN_RUTINA");
  });
  it("N2-18 consultar la rutina asignada devuelve la rutina con ejercicios", async () => {
    const u = await sembrarPersona("usuario");
    const r = await sembrarRutina(t);
    await asig.asignar({ usuario_id: u.id, rutina_id: r.id });
    const c = await asig.consultarRutinaDeUsuario(u.id);
    assert.equal(c.rutina.ejercicios.length, 1);
  });
});

describe("Utilidades compartidas (Sprints 1 a 5)", () => {
  it("N1-30 leerId acepta enteros positivos y rechaza texto, decimales, negativos y > 2147483647", () => {
    assert.equal(leerId("15"), 15);
    for (const malo of ["x", "1.5", "-1", "", null, undefined, "2147483648"]) {
      assert.throws(() => leerId(malo), (e) => e instanceof AppError && e.codigo === "ID_INVALIDO", String(malo));
    }
  });
  it("N1-31 formatearFecha no mueve el día por la zona horaria", () => {
    assert.equal(formatearFecha("2026-11-17"), "17 nov 2026");
    assert.equal(formatearFecha("2026-01-01T00:00:00.000Z"), "1 ene 2026");
    assert.equal(formatearFecha("basura"), "basura");
  });
  it("N1-32 AppError conserva estado, código y campos", () => {
    const e = new AppError(409, "X", "msg", ["a"]);
    assert.deepEqual([e.estado, e.codigo, e.message, e.campos], [409, "X", "msg", ["a"]]);
  });
});
