import { describe, it, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import { pool } from "../src/config/db.js";
import * as pagos from "../src/services/pagos.service.js";
import { limpiar, cerrar, sembrarPersona, sembrarCobro, capturar, periodoDesplazado } from "./helpers.js";

let admin, u;
const P = periodoDesplazado(0);

beforeEach(async () => {
  await limpiar();
  admin = await sembrarPersona("administrador");
  u = await sembrarPersona("usuario");
});
after(cerrar);

const pago = (extra = {}) => ({ usuario_id: u.id, concepto: "Mensualidad", periodo: P, valor: 80000, ...extra });

describe("Sprint 3 · E3-HU1 registrar pago", () => {
  it("N3-01 registra un pago sin cobro previo y crea la obligación saldada", async () => {
    const r = await pagos.registrar(pago(), admin);
    assert.equal(r.valor, 80000);
    const { rows } = await pool.query("SELECT estado FROM obligaciones WHERE usuario_id=$1", [u.id]);
    assert.equal(rows[0].estado, "Pagada");
  });
  it("N3-02 sin usuario seleccionado -> USUARIO_NO_SELECCIONADO", async () => {
    const e = await capturar(() => pagos.registrar(pago({ usuario_id: "" }), admin));
    assert.equal(e.codigo, "USUARIO_NO_SELECCIONADO");
  });
  it("N3-03 usuario inexistente -> 404 USUARIO_NO_ENCONTRADO", async () => {
    const e = await capturar(() => pagos.registrar(pago({ usuario_id: 9999 }), admin));
    assert.equal(e.estado, 404);
    assert.equal(e.codigo, "USUARIO_NO_ENCONTRADO");
  });
  it("N3-04 a un entrenador no se le registran pagos -> USUARIO_NO_PAGA", async () => {
    const t = await sembrarPersona("entrenador");
    const e = await capturar(() => pagos.registrar(pago({ usuario_id: t.id }), admin));
    assert.equal(e.codigo, "USUARIO_NO_PAGA");
  });
  it("N3-05 id con texto o fuera de rango -> ID_INVALIDO", async () => {
    for (const malo of ["abc", "1.5", "-3", "99999999999"]) {
      const e = await capturar(() => pagos.registrar(pago({ usuario_id: malo }), admin));
      assert.equal(e.codigo, "ID_INVALIDO", `usuario_id=${malo}`);
    }
  });
  it("N3-06 valor vacío, cero, negativo o con texto -> VALOR_INVALIDO", async () => {
    for (const malo of ["", 0, -5, "abc", "12.345", "1e3"]) {
      const e = await capturar(() => pagos.registrar(pago({ valor: malo }), admin));
      assert.equal(e?.codigo, "VALOR_INVALIDO", `valor=${malo}`);
    }
  });
  it("N3-07 valor límite: 0.01 se acepta y 50.000.000 se acepta", async () => {
    await pagos.registrar(pago({ valor: "0.01", concepto: "Min" }), admin);
    await pagos.registrar(pago({ valor: 50000000, concepto: "Max" }), admin);
    const { rows } = await pool.query("SELECT count(*)::int n FROM pagos");
    assert.equal(rows[0].n, 2);
  });
  it("N3-08 [D8] un valor mayor a $50.000.000 se rechaza", async () => {
    const e = await capturar(() => pagos.registrar(pago({ valor: 50000001 }), admin));
    assert.equal(e?.codigo, "VALOR_INVALIDO");
    assert.match(e.message, /no puede superar \$50\.000\.000/);
  });
  it("N3-09 [D8] 9.999.999.999,99 (tope técnico) también se rechaza", async () => {
    const e = await capturar(() => pagos.registrar(pago({ valor: "9999999999.99" }), admin));
    assert.equal(e?.codigo, "VALOR_INVALIDO");
  });
  it("N3-10 período con formato inválido -> PERIODO_INVALIDO", async () => {
    for (const malo of ["2026-13", "2026-00", "26-10", "2026/10", "abcd-ef"]) {
      const e = await capturar(() => pagos.registrar(pago({ periodo: malo }), admin));
      assert.equal(e?.codigo, "PERIODO_INVALIDO", `periodo=${malo}`);
    }
  });
  it("N3-11 [D7] período anterior a 2020-01 -> PERIODO_FUERA_DE_RANGO", async () => {
    const e = await capturar(() => pagos.registrar(pago({ periodo: "1900-01" }), admin));
    assert.equal(e?.codigo, "PERIODO_FUERA_DE_RANGO");
  });
  it("N3-12 [D7] período a más de 12 meses en el futuro -> PERIODO_FUERA_DE_RANGO", async () => {
    const e = await capturar(() => pagos.registrar(pago({ periodo: "2099-12" }), admin));
    assert.equal(e?.codigo, "PERIODO_FUERA_DE_RANGO");
  });
  it("N3-13 [D7] límites del período: 2020-01 y el mes +12 se aceptan", async () => {
    await pagos.registrar(pago({ periodo: "2020-01", concepto: "A" }), admin);
    await pagos.registrar(pago({ periodo: periodoDesplazado(12), concepto: "B" }), admin);
    const { rows } = await pool.query("SELECT count(*)::int n FROM pagos");
    assert.equal(rows[0].n, 2);
  });
  it("N3-14 [D6] el concepto con etiquetas HTML se rechaza", async () => {
    const e = await capturar(() => pagos.registrar(pago({ concepto: "<script>alert(1)</script>" }), admin));
    assert.equal(e?.codigo, "CONCEPTO_INVALIDO");
  });
  it("N3-15 [D6] el concepto con emojis o símbolos se rechaza", async () => {
    for (const malo of ["Yoga 💪", "Pago $$", "Plan #1", "A;B", "  -inicio"]) {
      const e = await capturar(() => pagos.registrar(pago({ concepto: malo }), admin));
      assert.equal(e?.codigo, "CONCEPTO_INVALIDO", `concepto=${malo}`);
    }
  });
  it("N3-16 [D6] conceptos válidos con tilde, número y signos permitidos se aceptan", async () => {
    for (const bueno of ["Clase de Yoga", "Matrícula 2026", "Plan (Anual) 1/2", "Año nuevo, ok."]) {
      const r = await pagos.registrar(pago({ concepto: bueno }), admin);
      assert.ok(r.id);
    }
  });
  it("N3-17 concepto de 81 caracteres -> CONCEPTO_INVALIDO; de 80 se acepta", async () => {
    const e = await capturar(() => pagos.registrar(pago({ concepto: "a".repeat(81) }), admin));
    assert.equal(e?.codigo, "CONCEPTO_INVALIDO");
    const r = await pagos.registrar(pago({ concepto: "a".repeat(80) }), admin);
    assert.ok(r.id);
  });
  it("N3-18 sin concepto se usa «Mensualidad»", async () => {
    const r = await pagos.registrar(pago({ concepto: "   " }), admin);
    assert.equal(r.concepto, "Mensualidad");
  });
  it("N3-19 [D5] a un usuario inactivo no se le registra un pago", async () => {
    const i = await sembrarPersona("usuario", { estado: "Inactivo" });
    const e = await capturar(() => pagos.registrar(pago({ usuario_id: i.id }), admin));
    assert.equal(e?.codigo, "USUARIO_INACTIVO");
  });
  it("N3-20 pago duplicado de la misma obligación -> PAGO_DUPLICADO", async () => {
    await pagos.registrar(pago(), admin);
    const e = await capturar(() => pagos.registrar(pago(), admin));
    assert.equal(e.codigo, "PAGO_DUPLICADO");
  });
  it("N3-21 [D2] «yoga» y «Yoga» son la misma obligación -> PAGO_DUPLICADO", async () => {
    await pagos.registrar(pago({ concepto: "Yoga" }), admin);
    const e = await capturar(() => pagos.registrar(pago({ concepto: "yoga" }), admin));
    assert.equal(e?.codigo, "PAGO_DUPLICADO");
  });
  it("N3-22 un pago con cobro pendiente del mismo valor lo salda", async () => {
    const c = await sembrarCobro(u, { periodo: P });
    await pagos.registrar(pago(), admin);
    const { rows } = await pool.query("SELECT estado FROM obligaciones WHERE id=$1", [c.id]);
    assert.equal(rows[0].estado, "Pagada");
  });
  it("N3-23 [D1] un pago menor al cobro pendiente se rechaza y el cobro sigue pendiente", async () => {
    const c = await sembrarCobro(u, { periodo: P });
    const e = await capturar(() => pagos.registrar(pago({ valor: 30000 }), admin));
    assert.equal(e?.codigo, "PAGO_VALOR_DISTINTO");
    const { rows } = await pool.query("SELECT estado FROM obligaciones WHERE id=$1", [c.id]);
    assert.equal(rows[0].estado, "Pendiente");
  });
  it("N3-24 [D1] un pago mayor al cobro pendiente también se rechaza", async () => {
    await sembrarCobro(u, { periodo: P });
    const e = await capturar(() => pagos.registrar(pago({ valor: 90000 }), admin));
    assert.equal(e?.codigo, "PAGO_VALOR_DISTINTO");
  });
  it("N3-25 transaccionalidad: un pago duplicado rechazado no deja filas de más", async () => {
    await pagos.registrar(pago(), admin);
    await capturar(() => pagos.registrar(pago(), admin));
    const o = await pool.query("SELECT count(*)::int n FROM obligaciones");
    const p = await pool.query("SELECT count(*)::int n FROM pagos");
    assert.deepEqual([o.rows[0].n, p.rows[0].n], [1, 1]);
  });
  it("N3-26 concurrencia: dos pagos simultáneos de lo mismo -> solo uno se registra", async () => {
    const r = await Promise.allSettled([pagos.registrar(pago(), admin), pagos.registrar(pago(), admin)]);
    assert.equal(r.filter((x) => x.status === "fulfilled").length, 1);
    assert.equal(r.find((x) => x.status === "rejected").reason.codigo, "PAGO_DUPLICADO");
  });
});

describe("Sprint 3 · E3-HU2 historial de pagos", () => {
  it("N3-27 el usuario consulta su historial con total y cantidad", async () => {
    await pagos.registrar(pago({ concepto: "A", valor: 1000 }), admin);
    await pagos.registrar(pago({ concepto: "B", valor: 2500.5 }), admin);
    const h = await pagos.consultarHistorial(u.id, "");
    assert.equal(h.resumen.cantidad, 2);
    assert.equal(h.resumen.total, 3500.5);
  });
  it("N3-28 historial de un usuario sin pagos -> lista vacía y total 0", async () => {
    const h = await pagos.consultarHistorial(u.id, "");
    assert.deepEqual(h.resumen, { cantidad: 0, total: 0 });
  });
  it("N3-29 filtro por período devuelve solo ese mes", async () => {
    await pagos.registrar(pago({ periodo: "2026-01", concepto: "A" }), admin);
    await pagos.registrar(pago({ periodo: "2026-02", concepto: "B" }), admin);
    const h = await pagos.consultarHistorial(u.id, "2026-02");
    assert.equal(h.pagos.length, 1);
  });
  it("N3-30 período de filtro inválido -> PERIODO_INVALIDO", async () => {
    const e = await capturar(() => pagos.consultarHistorial(u.id, "2026-99"));
    assert.equal(e.codigo, "PERIODO_INVALIDO");
  });
  it("N3-31 un usuario no ve los pagos de otro", async () => {
    const otro = await sembrarPersona("usuario");
    await pagos.registrar(pago({ usuario_id: otro.id }), admin);
    const h = await pagos.consultarHistorial(u.id, "");
    assert.equal(h.pagos.length, 0);
  });
  it("N3-32 [D9] el administrador filtra el listado por usuario_id", async () => {
    const otro = await sembrarPersona("usuario");
    await pagos.registrar(pago(), admin);
    await pagos.registrar(pago({ usuario_id: otro.id }), admin);
    const lista = await pagos.listarRecientes(u.id, "");
    assert.equal(lista.length, 1);
    assert.equal(lista[0].usuario_id ?? lista[0].usuario?.id ?? u.id, u.id);
  });
  it("N3-33 [D9] el administrador filtra el listado por período", async () => {
    await pagos.registrar(pago({ periodo: "2026-01", concepto: "A" }), admin);
    await pagos.registrar(pago({ periodo: "2026-02", concepto: "B" }), admin);
    const lista = await pagos.listarRecientes("", "2026-01");
    assert.equal(lista.length, 1);
  });
  it("N3-34 [D9] filtrar por un usuario inexistente -> 404", async () => {
    const e = await capturar(() => pagos.listarRecientes(9999, ""));
    assert.equal(e?.estado, 404);
  });
});

describe("Sprint 3 · E3-HU3 cobros pendientes", () => {
  it("N3-35 genera un cobro pendiente", async () => {
    const c = await pagos.generarCobro(pago(), admin);
    assert.equal(c.estado, "Pendiente");
  });
  it("N3-36 cobro duplicado -> COBRO_DUPLICADO", async () => {
    await pagos.generarCobro(pago());
    const e = await capturar(() => pagos.generarCobro(pago()));
    assert.equal(e.codigo, "COBRO_DUPLICADO");
  });
  it("N3-37 [D2] «yoga» y «Yoga» se tratan como el mismo cobro", async () => {
    await pagos.generarCobro(pago({ concepto: "Yoga" }));
    const e = await capturar(() => pagos.generarCobro(pago({ concepto: "yoga" })));
    assert.equal(e?.codigo, "COBRO_DUPLICADO");
  });
  it("N3-38 [D5] no se genera un cobro a un usuario inactivo", async () => {
    const i = await sembrarPersona("usuario", { estado: "Inactivo" });
    const e = await capturar(() => pagos.generarCobro(pago({ usuario_id: i.id })));
    assert.equal(e?.codigo, "USUARIO_INACTIVO");
  });
  it("N3-39 [D8] cobro mayor a $50.000.000 se rechaza", async () => {
    const e = await capturar(() => pagos.generarCobro(pago({ valor: 60000000 })));
    assert.equal(e?.codigo, "VALOR_INVALIDO");
  });
  it("N3-40 [D6] cobro con símbolos en el concepto se rechaza", async () => {
    const e = await capturar(() => pagos.generarCobro(pago({ concepto: "Cobro 🔥" })));
    assert.equal(e?.codigo, "CONCEPTO_INVALIDO");
  });
  it("N3-41 el administrador ve los pendientes con total", async () => {
    await pagos.generarCobro(pago({ concepto: "A", valor: 1000 }));
    await pagos.generarCobro(pago({ concepto: "B", valor: 2000 }));
    const r = await pagos.consultarPendientes("");
    assert.deepEqual(r.resumen, { cantidad: 2, total: 3000 });
  });
  it("N3-42 pendientes de un usuario inexistente -> 404", async () => {
    const e = await capturar(() => pagos.consultarPendientes(9999));
    assert.equal(e.estado, 404);
  });
  it("N3-43 el usuario solo ve SUS pendientes", async () => {
    const otro = await sembrarPersona("usuario");
    await pagos.generarCobro(pago());
    await pagos.generarCobro(pago({ usuario_id: otro.id }));
    const r = await pagos.consultarMisPendientes(u.id);
    assert.equal(r.resumen.cantidad, 1);
  });
  it("N3-44 un cobro pagado ya no aparece como pendiente", async () => {
    await pagos.generarCobro(pago());
    await pagos.registrar(pago(), admin);
    const r = await pagos.consultarMisPendientes(u.id);
    assert.equal(r.resumen.cantidad, 0);
  });
});

describe("Sprint 3 · E3-HU4 actualizar estado", () => {
  it("N3-45 marcar «Pagada» crea el pago a nombre del administrador", async () => {
    const c = await sembrarCobro(u);
    const r = await pagos.actualizarEstado(c.id, { estado: "Pagada" }, admin);
    assert.equal(r.estado, "Pagada");
    const { rows } = await pool.query("SELECT registrado_por FROM pagos WHERE obligacion_id=$1", [c.id]);
    assert.equal(rows[0].registrado_por, admin.id);
  });
  it("N3-46 volver a «Pendiente» elimina el pago", async () => {
    const c = await sembrarCobro(u);
    await pagos.actualizarEstado(c.id, { estado: "Pagada" }, admin);
    await pagos.actualizarEstado(c.id, { estado: "Pendiente" }, admin);
    const { rows } = await pool.query("SELECT count(*)::int n FROM pagos");
    assert.equal(rows[0].n, 0);
  });
  it("N3-47 el mismo estado dos veces -> ESTADO_SIN_CAMBIOS", async () => {
    const c = await sembrarCobro(u);
    const e = await capturar(() => pagos.actualizarEstado(c.id, { estado: "Pendiente" }, admin));
    assert.equal(e.codigo, "ESTADO_SIN_CAMBIOS");
  });
  it("N3-48 estado fuera de la lista -> ESTADO_INVALIDO", async () => {
    const c = await sembrarCobro(u);
    for (const malo of ["Anulada", "", "123"]) {
      const e = await capturar(() => pagos.actualizarEstado(c.id, { estado: malo }, admin));
      assert.equal(e.codigo, "ESTADO_INVALIDO", `estado=${malo}`);
    }
  });
  it("N3-49 [D10] «pagada», «PAGADA» y « PENDIENTE » se aceptan", async () => {
    const c = await sembrarCobro(u);
    const a = await pagos.actualizarEstado(c.id, { estado: "pagada" }, admin);
    assert.equal(a.estado, "Pagada");
    const b = await pagos.actualizarEstado(c.id, { estado: " PENDIENTE " }, admin);
    assert.equal(b.estado, "Pendiente");
  });
  it("N3-50 cobro inexistente -> 404 PAGO_NO_ENCONTRADO", async () => {
    const e = await capturar(() => pagos.actualizarEstado(9999, { estado: "Pagada" }, admin));
    assert.equal(e.codigo, "PAGO_NO_ENCONTRADO");
  });
});
