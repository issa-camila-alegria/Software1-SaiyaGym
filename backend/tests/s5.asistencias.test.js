import { describe, it, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { pool } from "../src/config/db.js";
import * as asis from "../src/services/asistencias.service.js";
import { armarRacha } from "../src/services/asistencias.service.js";
import { limpiar, cerrar, sembrarPersona, sembrarMembresia, sembrarAsistencias, capturar } from "./helpers.js";

let admin, u;
beforeEach(async () => {
  await limpiar();
  admin = await sembrarPersona("administrador");
  u = await sembrarPersona("usuario");
});
after(cerrar);

describe("Sprint 5 · función pura armarRacha", () => {
  it("N5-01 sin tramos -> «Sin racha», actual 0", () => {
    const r = armarRacha([]);
    assert.equal(r.estado, "Sin racha");
    assert.equal(r.actual, 0);
  });
  it("N5-02 último tramo termina hoy -> «Activa» con los días del tramo", () => {
    const r = armarRacha([{ dias: 3, fin: "2026-10-03", dias_desde_fin: 0 }]);
    assert.equal(r.estado, "Activa");
    assert.equal(r.actual, 3);
    assert.equal(r.asistio_hoy, true);
  });
  it("N5-03 termina ayer -> «En riesgo» y la racha sigue viva", () => {
    const r = armarRacha([{ dias: 4, fin: "2026-10-02", dias_desde_fin: 1 }]);
    assert.equal(r.estado, "En riesgo");
    assert.equal(r.actual, 4);
  });
  it("N5-04 terminó hace 2 días o más -> «Interrumpida», actual 0 y guarda la anterior", () => {
    const r = armarRacha([{ dias: 5, fin: "2026-10-01", dias_desde_fin: 2 }]);
    assert.equal(r.estado, "Interrumpida");
    assert.equal(r.actual, 0);
    assert.equal(r.racha_anterior, 5);
  });
  it("N5-05 la mejor racha es el tramo más largo, no el último", () => {
    const r = armarRacha([
      { dias: 2, fin: "2026-10-05", dias_desde_fin: 0 },
      { dias: 9, fin: "2026-09-01", dias_desde_fin: 34 },
    ]);
    assert.equal(r.mejor, 9);
    assert.equal(r.actual, 2);
  });
  it("N5-06 singular: «1 día» y plural: «3 días» en el mensaje", () => {
    assert.match(armarRacha([{ dias: 3, fin: "2026-10-03", dias_desde_fin: 1 }]).mensaje, /3 días/);
    assert.match(armarRacha([{ dias: 1, fin: "2026-10-03", dias_desde_fin: 1 }]).mensaje, /1 día[^s]/);
  });
});

describe("Sprint 5 · E5-HU1 registrar asistencia", () => {
  it("N5-07 registra la asistencia de hoy con membresía activa", async () => {
    await sembrarMembresia(u, admin, { inicio: -10, fin: 20 });
    const r = await asis.registrar(u.id);
    assert.equal(r.racha.estado, "Activa");
    assert.equal(r.racha.actual, 1);
  });
  it("N5-08 la segunda vez el mismo día -> ASISTENCIA_YA_REGISTRADA", async () => {
    await sembrarMembresia(u, admin);
    await asis.registrar(u.id);
    const e = await capturar(() => asis.registrar(u.id));
    assert.equal(e.codigo, "ASISTENCIA_YA_REGISTRADA");
  });
  it("N5-09 sin membresía no se registra -> MEMBRESIA_NO_VIGENTE", async () => {
    const e = await capturar(() => asis.registrar(u.id));
    assert.equal(e.codigo, "MEMBRESIA_NO_VIGENTE");
  });
  it("N5-10 membresía vencida no registra y el mensaje dice cuándo venció", async () => {
    await sembrarMembresia(u, admin, { inicio: -40, fin: -1 });
    const e = await capturar(() => asis.registrar(u.id));
    assert.equal(e.codigo, "MEMBRESIA_NO_VIGENTE");
    assert.match(e.message, /venció el/);
  });
  it("N5-11 membresía «Por iniciar» no registra y dice cuándo inicia", async () => {
    await sembrarMembresia(u, admin, { inicio: 3, fin: 33 });
    const e = await capturar(() => asis.registrar(u.id));
    assert.match(e.message, /inicia el/);
  });
  it("N5-12 con la membresía «Próxima a vencer» sí registra", async () => {
    await sembrarMembresia(u, admin, { inicio: -25, fin: 4 });
    const r = await asis.registrar(u.id);
    assert.ok(r.asistencia.id);
  });
  it("N5-13 [D14] con la membresía próxima a vencer se avisa del vencimiento", async () => {
    await sembrarMembresia(u, admin, { inicio: -25, fin: 4 });
    const r = await asis.registrar(u.id);
    assert.match(r.aviso ?? "", /Tu membresía vence el .* \(en 4 días\)\. Renuévala en la recepción\./);
  });
  it("N5-14 [D14] si vence hoy el aviso dice «hoy»", async () => {
    await sembrarMembresia(u, admin, { inicio: -30, fin: 0 });
    const r = await asis.registrar(u.id);
    assert.match(r.aviso ?? "", /\(hoy\)/);
  });
  it("N5-15 con membresía lejos de vencer no hay aviso", async () => {
    await sembrarMembresia(u, admin, { inicio: -5, fin: 25 });
    const r = await asis.registrar(u.id);
    assert.ok(!r.aviso);
  });
  it("N5-16 concurrencia: dos clics a la vez -> una sola asistencia", async () => {
    await sembrarMembresia(u, admin);
    const r = await Promise.allSettled([asis.registrar(u.id), asis.registrar(u.id)]);
    assert.equal(r.filter((x) => x.status === "fulfilled").length, 1);
    const { rows } = await pool.query("SELECT count(*)::int n FROM asistencias WHERE usuario_id=$1", [u.id]);
    assert.equal(rows[0].n, 1);
  });
  it("N5-17 un usuario inactivo no puede registrar si su membresía venció", async () => {
    const i = await sembrarPersona("usuario", { estado: "Inactivo" });
    const e = await capturar(() => asis.registrar(i.id));
    assert.equal(e.estado, 409);
  });
});

describe("Sprint 5 · E5-HU2 y E5-HU3 historial y racha", () => {
  it("N5-18 ayer y hoy seguidos -> racha Activa de 2 días", async () => {
    await sembrarMembresia(u, admin);
    await sembrarAsistencias(u, [-1]);
    const r = await asis.registrar(u.id);
    assert.equal(r.racha.actual, 2);
  });
  it("N5-19 un día sin asistir reinicia la racha a 1", async () => {
    await sembrarMembresia(u, admin);
    await sembrarAsistencias(u, [-3, -2]);
    const r = await asis.registrar(u.id);
    assert.equal(r.racha.actual, 1);
    assert.equal(r.racha.mejor, 2);
  });
  it("N5-20 asistió ayer pero no hoy -> «En riesgo»", async () => {
    await sembrarMembresia(u, admin);
    await sembrarAsistencias(u, [-2, -1]);
    const r = await asis.consultarRacha(u.id);
    assert.equal(r.estado, "En riesgo");
    assert.equal(r.actual, 2);
  });
  it("N5-21 última asistencia hace 5 días -> «Interrumpida»", async () => {
    await sembrarMembresia(u, admin);
    await sembrarAsistencias(u, [-6, -5]);
    const r = await asis.consultarRacha(u.id);
    assert.equal(r.estado, "Interrumpida");
  });
  it("N5-22 la mejor racha se conserva aunque la actual sea corta", async () => {
    await sembrarMembresia(u, admin);
    await sembrarAsistencias(u, [-20, -19, -18, -17, -16, -1]);
    const r = await asis.consultarRacha(u.id);
    assert.equal(r.mejor, 5);
    assert.equal(r.actual, 1);
  });
  it("N5-23 el historial viene del más reciente al más antiguo", async () => {
    await sembrarMembresia(u, admin);
    await sembrarAsistencias(u, [-5, -1, -3]);
    const d = await asis.consultarMia(u.id);
    const fechas = d.asistencias.map((a) => a.fecha);
    assert.deepEqual(fechas, [...fechas].sort().reverse());
  });
  it("N5-24 el historial se limita a 366 registros pero el total los cuenta todos", async () => {
    await sembrarMembresia(u, admin);
    await pool.query(
      "INSERT INTO asistencias (usuario_id, fecha) SELECT $1, CURRENT_DATE - g FROM generate_series(1, 400) g",
      [u.id]
    );
    const d = await asis.consultarMia(u.id);
    assert.equal(d.asistencias.length, 366);
    assert.equal(d.total, 400);
  });
  it("N5-25 puede_registrar es verdadero con membresía vigente y sin asistencia de hoy", async () => {
    await sembrarMembresia(u, admin);
    const d = await asis.consultarMia(u.id);
    assert.equal(d.puede_registrar, true);
  });
  it("N5-26 puede_registrar es falso si ya asistió hoy y explica por qué", async () => {
    await sembrarMembresia(u, admin);
    await asis.registrar(u.id);
    const d = await asis.consultarMia(u.id);
    assert.equal(d.puede_registrar, false);
    assert.match(d.motivo, /Ya registraste tu asistencia de hoy/);
  });
  it("N5-27 un usuario no ve las asistencias de otro", async () => {
    const otro = await sembrarPersona("usuario");
    await sembrarAsistencias(otro, [-1, 0]);
    const d = await asis.consultarMia(u.id);
    assert.equal(d.total, 0);
  });
  it("N5-28 [D3] racha «En riesgo» con la membresía vencida: el aviso pide renovar", async () => {
    await sembrarMembresia(u, admin, { inicio: -40, fin: -1 });
    await sembrarAsistencias(u, [-2, -1]);
    const r = await asis.consultarRacha(u.id);
    assert.equal(r.estado, "En riesgo");
    assert.match(r.mensaje, /membresía no está vigente\. Renuévala en la recepción/);
  });
  it("N5-29 [D3] el aviso de renovar también aparece en la consulta completa", async () => {
    await sembrarMembresia(u, admin, { inicio: -40, fin: -1 });
    await sembrarAsistencias(u, [-1]);
    const d = await asis.consultarMia(u.id);
    assert.match(d.racha.mensaje, /Renuévala en la recepción/);
  });
  it("N5-30 [D3] con la membresía vigente el aviso normal NO pide renovar", async () => {
    await sembrarMembresia(u, admin);
    await sembrarAsistencias(u, [-1]);
    const r = await asis.consultarRacha(u.id);
    assert.match(r.mensaje, /Registra tu asistencia hoy para mantenerla/);
  });
});
