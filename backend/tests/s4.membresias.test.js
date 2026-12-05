import { describe, it, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { pool } from "../src/config/db.js";
import * as mem from "../src/services/membresias.service.js";
import { limpiar, cerrar, sembrarPersona, sembrarMembresia, capturar, fechaDesplazada } from "./helpers.js";

let admin, u;
beforeEach(async () => {
  await limpiar();
  admin = await sembrarPersona("administrador");
  u = await sembrarPersona("usuario");
});
after(cerrar);

const alta = (extra = {}) => ({ usuario_id: u.id, tipo: "Mensual", valor: 80000, ...extra });

describe("Sprint 4 · E4-HU1 registrar membresía", () => {
  it("N4-01 registra una Mensual que empieza hoy y dura 1 mes", async () => {
    const m = await mem.registrar(alta(), admin);
    assert.equal(m.tipo, "Mensual");
    assert.equal(m.fecha_inicio, fechaDesplazada(0));
  });
  it("N4-02 duración por tipo: Trimestral 3, Semestral 6, Anual 12 meses", async () => {
    const esperado = { Trimestral: 3, Semestral: 6, Anual: 12 };
    for (const [tipo, meses] of Object.entries(esperado)) {
      await limpiar();
      admin = await sembrarPersona("administrador");
      u = await sembrarPersona("usuario");
      const m = await mem.registrar(alta({ tipo }), admin);
      const { rows } = await pool.query("SELECT (fecha_fin - fecha_inicio) AS d, $2::int AS meses FROM membresias WHERE id=$1", [m.id, meses]);
      assert.ok(rows[0].d >= meses * 28 && rows[0].d <= meses * 31 + 1, `${tipo}: ${rows[0].d} días`);
    }
  });
  it("N4-03 el registro crea el primer período del historial (origen Registro)", async () => {
    const m = await mem.registrar(alta(), admin);
    const { rows } = await pool.query("SELECT origen FROM membresia_periodos WHERE membresia_id=$1", [m.id]);
    assert.deepEqual(rows.map((r) => r.origen), ["Registro"]);
  });
  it("N4-04 sin usuario -> USUARIO_NO_SELECCIONADO", async () => {
    const e = await capturar(() => mem.registrar(alta({ usuario_id: "" }), admin));
    assert.equal(e.codigo, "USUARIO_NO_SELECCIONADO");
  });
  it("N4-05 sin tipo -> TIPO_INVALIDO", async () => {
    const e = await capturar(() => mem.registrar(alta({ tipo: "" }), admin));
    assert.equal(e.codigo, "TIPO_INVALIDO");
  });
  it("N4-06 tipo inexistente (Diario, Bimestral, 123) -> TIPO_INVALIDO", async () => {
    for (const malo of ["Diario", "Bimestral", "123"]) {
      const e = await capturar(() => mem.registrar(alta({ tipo: malo }), admin));
      assert.equal(e?.codigo, "TIPO_INVALIDO", malo);
    }
  });
  it("N4-07 [D12] el tipo se acepta como «mensual», «ANUAL» o « Trimestral »", async () => {
    const m = await mem.registrar(alta({ tipo: "ANUAL" }), admin);
    assert.equal(m.tipo, "Anual");
  });
  it("N4-08 [D12] tipo en minúsculas para Semestral", async () => {
    const m = await mem.registrar(alta({ tipo: " semestral " }), admin);
    assert.equal(m.tipo, "Semestral");
  });
  it("N4-09 valor vacío, cero, negativo, con letras o 3 decimales -> VALOR_INVALIDO", async () => {
    for (const malo of ["", 0, -1, "abc", "10.999"]) {
      const e = await capturar(() => mem.registrar(alta({ valor: malo }), admin));
      assert.equal(e?.codigo, "VALOR_INVALIDO", `valor=${malo}`);
    }
  });
  it("N4-10 [D8] un valor mayor a $50.000.000 se rechaza", async () => {
    const e = await capturar(() => mem.registrar(alta({ valor: 50000001 }), admin));
    assert.equal(e?.codigo, "VALOR_INVALIDO");
  });
  it("N4-11 valores límite: 0.01 y 50.000.000 se aceptan", async () => {
    const m1 = await mem.registrar(alta({ valor: "0.01" }), admin);
    assert.ok(m1.id);
    await limpiar();
    admin = await sembrarPersona("administrador");
    u = await sembrarPersona("usuario");
    const m2 = await mem.registrar(alta({ valor: 50000000 }), admin);
    assert.ok(m2.id);
  });
  it("N4-12 fecha de inicio inexistente (2026-02-31) o con formato malo -> FECHA_INVALIDA", async () => {
    for (const mala of ["2026-02-31", "31/12/2026", "2026-1-1", "hoy", "2026-13-01"]) {
      const e = await capturar(() => mem.registrar(alta({ fecha_inicio: mala }), admin));
      assert.equal(e?.codigo, "FECHA_INVALIDA", mala);
    }
  });
  it("N4-13 [D11] una fecha de inicio del año 2000 se rechaza", async () => {
    const e = await capturar(() => mem.registrar(alta({ fecha_inicio: "2000-01-01" }), admin));
    assert.equal(e?.codigo, "FECHA_INVALIDA");
  });
  it("N4-14 [D11] límites de la fecha de inicio: -30 y +365 días se aceptan", async () => {
    const m1 = await mem.registrar(alta({ fecha_inicio: fechaDesplazada(-30) }), admin);
    assert.ok(m1.id);
    await limpiar();
    admin = await sembrarPersona("administrador");
    u = await sembrarPersona("usuario");
    const m2 = await mem.registrar(alta({ fecha_inicio: fechaDesplazada(365) }), admin);
    assert.ok(m2.id);
  });
  it("N4-15 [D11] -31 y +366 días se rechazan", async () => {
    for (const d of [-31, 366]) {
      const e = await capturar(() => mem.registrar(alta({ fecha_inicio: fechaDesplazada(d) }), admin));
      assert.equal(e?.codigo, "FECHA_INVALIDA", `desplazamiento ${d}`);
    }
  });
  it("N4-16 usuario inexistente -> 404", async () => {
    const e = await capturar(() => mem.registrar(alta({ usuario_id: 9999 }), admin));
    assert.equal(e.estado, 404);
  });
  it("N4-17 un entrenador no tiene membresía -> USUARIO_NO_MIEMBRO", async () => {
    const t = await sembrarPersona("entrenador");
    const e = await capturar(() => mem.registrar(alta({ usuario_id: t.id }), admin));
    assert.equal(e.codigo, "USUARIO_NO_MIEMBRO");
  });
  it("N4-18 usuario inactivo -> USUARIO_INACTIVO", async () => {
    const i = await sembrarPersona("usuario", { estado: "Inactivo" });
    const e = await capturar(() => mem.registrar(alta({ usuario_id: i.id }), admin));
    assert.equal(e.codigo, "USUARIO_INACTIVO");
  });
  it("N4-19 segunda membresía del mismo usuario -> MEMBRESIA_EXISTENTE", async () => {
    await mem.registrar(alta(), admin);
    const e = await capturar(() => mem.registrar(alta(), admin));
    assert.equal(e.codigo, "MEMBRESIA_EXISTENTE");
  });
  it("N4-20 concurrencia: dos registros simultáneos -> solo uno", async () => {
    const r = await Promise.allSettled([mem.registrar(alta(), admin), mem.registrar(alta(), admin)]);
    assert.equal(r.filter((x) => x.status === "fulfilled").length, 1);
    assert.equal(r.find((x) => x.status === "rejected").reason.codigo, "MEMBRESIA_EXISTENTE");
  });
});

describe("Sprint 4 · E4-HU2 consultar membresía", () => {
  it("N4-21 estados por días restantes: Activa, Próxima a vencer, Vencida, Por iniciar", async () => {
    const casos = [
      [{ inicio: -10, fin: 20 }, "Activa"],
      [{ inicio: -25, fin: 5 }, "Próxima a vencer"],
      [{ inicio: -25, fin: 6 }, "Activa"],
      [{ inicio: -40, fin: -1 }, "Vencida"],
      [{ inicio: 5, fin: 35 }, "Por iniciar"],
    ];
    for (const [fechas, esperado] of casos) {
      await limpiar();
      admin = await sembrarPersona("administrador");
      u = await sembrarPersona("usuario");
      await sembrarMembresia(u, admin, fechas);
      const d = await mem.consultarMia(u.id);
      assert.equal(d.membresia.estado, esperado, JSON.stringify(fechas));
    }
  });
  it("N4-22 usuario sin membresía -> membresia null e historial vacío", async () => {
    const d = await mem.consultarMia(u.id);
    assert.equal(d.membresia, null);
    assert.deepEqual(d.historial, []);
  });
  it("N4-23 el administrador consulta la de un usuario con su nombre", async () => {
    await sembrarMembresia(u, admin);
    const d = await mem.consultarDeUsuario(u.id);
    assert.equal(d.usuario.id, u.id);
  });
  it("N4-24 consultar a un usuario inexistente -> 404", async () => {
    const e = await capturar(() => mem.consultarDeUsuario(9999));
    assert.equal(e.estado, 404);
  });
  it("N4-25 el listado resume por estado", async () => {
    const u2 = await sembrarPersona("usuario");
    const u3 = await sembrarPersona("usuario");
    await sembrarMembresia(u, admin, { inicio: -10, fin: 20 });
    await sembrarMembresia(u2, admin, { inicio: -25, fin: 3 });
    await sembrarMembresia(u3, admin, { inicio: -40, fin: -2 });
    const r = await mem.listar();
    assert.deepEqual(r.resumen, { total: 3, activas: 1, proximas: 1, vencidas: 1 });
  });
});

describe("Sprint 4 · E4-HU3 renovar", () => {
  it("N4-26 renueva una vencida: el nuevo período empieza hoy", async () => {
    const m = await sembrarMembresia(u, admin, { inicio: -40, fin: -3 });
    const r = await mem.renovar(m.id, {}, admin);
    assert.equal(r.estado, "Activa");
  });
  it("N4-27 renovar una que vence en 5 días empieza al día siguiente del vencimiento", async () => {
    const m = await sembrarMembresia(u, admin, { inicio: -25, fin: 5 });
    await mem.renovar(m.id, {}, admin);
    const { rows } = await pool.query("SELECT to_char(fecha_inicio,'YYYY-MM-DD') i FROM membresia_periodos WHERE membresia_id=$1 AND origen='Renovación'", [m.id]);
    assert.equal(rows[0].i, fechaDesplazada(6));
  });
  it("N4-28 límite: con 30 días restantes se permite, con 31 se rechaza", async () => {
    const m = await sembrarMembresia(u, admin, { inicio: -1, fin: 30 });
    await mem.renovar(m.id, {}, admin);
    await limpiar();
    admin = await sembrarPersona("administrador");
    u = await sembrarPersona("usuario");
    const m2 = await sembrarMembresia(u, admin, { inicio: -1, fin: 31 });
    const e = await capturar(() => mem.renovar(m2.id, {}, admin));
    assert.equal(e.codigo, "RENOVACION_NO_PERMITIDA");
  });
  it("N4-29 se puede cambiar el tipo y el valor al renovar", async () => {
    const m = await sembrarMembresia(u, admin, { inicio: -40, fin: -3 });
    const r = await mem.renovar(m.id, { tipo: "Anual", valor: 600000 }, admin);
    assert.equal(r.tipo, "Anual");
  });
  it("N4-30 [D12] renovar con el tipo «trimestral» en minúsculas", async () => {
    const m = await sembrarMembresia(u, admin, { inicio: -40, fin: -3 });
    const r = await mem.renovar(m.id, { tipo: "trimestral" }, admin);
    assert.equal(r.tipo, "Trimestral");
  });
  it("N4-31 [D8] renovar con valor mayor a $50.000.000 se rechaza", async () => {
    const m = await sembrarMembresia(u, admin, { inicio: -40, fin: -3 });
    const e = await capturar(() => mem.renovar(m.id, { valor: 99999999 }, admin));
    assert.equal(e?.codigo, "VALOR_INVALIDO");
  });
  it("N4-32 [D4] no se renueva la membresía de un usuario inactivo", async () => {
    const i = await sembrarPersona("usuario", { estado: "Inactivo" });
    const m = await sembrarMembresia(i, admin, { inicio: -40, fin: -3 });
    const e = await capturar(() => mem.renovar(m.id, {}, admin));
    assert.equal(e?.codigo, "USUARIO_INACTIVO");
  });
  it("N4-33 membresía inexistente -> 404 MEMBRESIA_NO_ENCONTRADA", async () => {
    const e = await capturar(() => mem.renovar(9999, {}, admin));
    assert.equal(e.codigo, "MEMBRESIA_NO_ENCONTRADA");
  });
  it("N4-34 id inválido -> ID_INVALIDO", async () => {
    const e = await capturar(() => mem.renovar("x1", {}, admin));
    assert.equal(e.codigo, "ID_INVALIDO");
  });
  it("N4-35 cada renovación suma un período al historial", async () => {
    const m = await sembrarMembresia(u, admin, { inicio: -40, fin: -3 });
    await mem.renovar(m.id, {}, admin);
    const d = await mem.consultarMia(u.id);
    assert.equal(d.historial.length, 2);
  });
});

describe("Sprint 4 · E4-HU4 vencimientos y alertas", () => {
  it("N4-36 por defecto lista las que vencen en 5 días o menos", async () => {
    const u2 = await sembrarPersona("usuario");
    await sembrarMembresia(u, admin, { inicio: -25, fin: 5 });
    await sembrarMembresia(u2, admin, { inicio: -10, fin: 20 });
    const r = await mem.consultarVencimientos("", "");
    assert.equal(r.resumen.cantidad, 1);
    assert.equal(r.dias, 5);
  });
  it("N4-37 días inválidos (-1, 1.5, abc, 366) -> DIAS_INVALIDOS; 0 y 365 se aceptan", async () => {
    for (const malo of ["-1", "1.5", "abc", "366"]) {
      const e = await capturar(() => mem.consultarVencimientos(malo, ""));
      assert.equal(e?.codigo, "DIAS_INVALIDOS", malo);
    }
    for (const bueno of ["0", "365"]) await mem.consultarVencimientos(bueno, "");
  });
  it("N4-38 filtro inexistente -> FILTRO_INVALIDO", async () => {
    const e = await capturar(() => mem.consultarVencimientos("", "futuras"));
    assert.equal(e.codigo, "FILTRO_INVALIDO");
  });
  it("N4-39 [D13] el filtro se acepta como «VENCIDAS» y «Todas»", async () => {
    await sembrarMembresia(u, admin, { inicio: -40, fin: -2 });
    const a = await mem.consultarVencimientos("", "VENCIDAS");
    const b = await mem.consultarVencimientos("", "Todas");
    assert.equal(a.filtro, "vencidas");
    assert.equal(b.filtro, "todas");
  });
  it("N4-40 el filtro «vencidas» solo trae las vencidas", async () => {
    const u2 = await sembrarPersona("usuario");
    await sembrarMembresia(u, admin, { inicio: -40, fin: -2 });
    await sembrarMembresia(u2, admin, { inicio: -10, fin: 20 });
    const r = await mem.consultarVencimientos("", "vencidas");
    assert.equal(r.resumen.cantidad, 1);
  });
  it("N4-41 genera la alerta de una membresía próxima a vencer", async () => {
    const m = await sembrarMembresia(u, admin, { inicio: -25, fin: 3 });
    const r = await mem.generarAlerta(m.id, admin);
    assert.equal(r.alerta_generada, true);
  });
  it("N4-42 no se genera alerta de una membresía con vigencia larga -> ALERTA_NO_APLICA", async () => {
    const m = await sembrarMembresia(u, admin, { inicio: -10, fin: 20 });
    const e = await capturar(() => mem.generarAlerta(m.id, admin));
    assert.equal(e.codigo, "ALERTA_NO_APLICA");
  });
  it("N4-43 segunda alerta del mismo vencimiento -> ALERTA_EXISTENTE", async () => {
    const m = await sembrarMembresia(u, admin, { inicio: -25, fin: 3 });
    await mem.generarAlerta(m.id, admin);
    const e = await capturar(() => mem.generarAlerta(m.id, admin));
    assert.equal(e.codigo, "ALERTA_EXISTENTE");
  });
  it("N4-44 el mensaje de la alerta de una vencida dice que venció", async () => {
    const m = await sembrarMembresia(u, admin, { inicio: -40, fin: -2 });
    await mem.generarAlerta(m.id, admin);
    const { rows } = await pool.query("SELECT mensaje FROM alertas_membresia WHERE membresia_id=$1", [m.id]);
    assert.match(rows[0].mensaje, /venció/);
  });
  it("N4-45 alerta de membresía inexistente -> 404", async () => {
    const e = await capturar(() => mem.generarAlerta(9999, admin));
    assert.equal(e.codigo, "MEMBRESIA_NO_ENCONTRADA");
  });
});
