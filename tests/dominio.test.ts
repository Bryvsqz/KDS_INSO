import assert from 'node:assert/strict'
import { test } from 'node:test'
import { registrarComanda } from '../src/server/aplicacion/comandas.ts'
import type { RegistroComandas } from '../src/server/aplicacion/comandas.ts'
import { marcarItemListo } from '../src/server/aplicacion/cocina.ts'
import { pagarCuenta } from '../src/server/aplicacion/pagar-cuenta.ts'
import { iniciarSesion } from '../src/server/aplicacion/acceso.ts'
import { validarCobro } from '../src/server/dominio/pago.ts'
import { estadoDePreparacion } from '../src/server/dominio/pedido.ts'

const mesero = { usuarioId: '1', pantallaId: 'salon', rol: 'MESERO' } as const
const comanda = { id: '10', numero: '10', estado: 'EN_COLA', canal: 'SALON', atencion_salon_id: '8' }
const entrada = { actor: mesero, mesaId: '8', lineas: [{ platoId: '1', cantidad: 2 }], referencia: 'ref' }

function memoriaComanda(cambios: Partial<RegistroComandas> = {}): RegistroComandas {
  return {
    previa: async () => undefined, estadoMesa: async () => 'LIBRE',
    platos: async () => [{ id: '1', nombre: 'Pollo', habilitado: true, estacionId: '1', precio: '12.50' }],
    abrirAtencion: async () => '8', guardar: async () => comanda, actualizarMesa: async () => {},
    registrarReferencia: async () => {}, auditar: async () => {}, ...cambios,
  }
}

test('La comanda conserva precio y estación validados antes de escribirse', async () => {
  const resultado = await registrarComanda(memoriaComanda({
    guardar: async (atencion, lineas) => {
      assert.equal(atencion, '8')
      assert.deepEqual(lineas, [{ platoId: '1', cantidad: 2, estacionId: '1', precio: '12.50' }])
      return comanda
    },
  }), entrada)
  assert.equal(resultado.id, '10')
})

test('Un reintento devuelve el pedido existente aunque la mesa tenga una cuenta pendiente', async () => {
  const registro = memoriaComanda({
    previa: async () => ({ coincide: true, comanda }),
    estadoMesa: async () => assert.fail('Un reintento no debe consultar la atención actual'),
  })
  assert.equal(await registrarComanda(registro, entrada), comanda)
})

test('La misma referencia con otros datos produce un conflicto', async () => {
  await assert.rejects(registrarComanda(memoriaComanda({ previa: async () => ({ coincide: false, comanda }) }), entrada),
    { motivo: 'CONFLICTO' })
})

test('La comanda rechaza platos duplicados y una carta que ya cambió', async () => {
  await assert.rejects(registrarComanda(memoriaComanda(), { ...entrada, lineas: [...entrada.lineas, ...entrada.lineas] }),
    { motivo: 'ENTRADA' })
  await assert.rejects(registrarComanda(memoriaComanda(), { ...entrada, lineas: [{ ...entrada.lineas[0], precio: '10.00' }] }),
    { motivo: 'CONFLICTO' })
})

test('El último ítem de un pedido para llevar requiere confirmación de empaque', async () => {
  const cocina = { ...mesero, rol: 'COCINERO' } as const
  const registro = { item: async () => ({ pendiente: true, requiereEmpaque: true }), completar: async () => 'LISTO' }
  await assert.rejects(marcarItemListo(registro, cocina, false), { motivo: 'CONFLICTO' })
  assert.deepEqual(await marcarItemListo(registro, cocina, true), { estado: 'LISTO' })
})

test('Los estados distinguen cancelación, cola, avance parcial y preparación completa', () => {
  assert.deepEqual([estadoDePreparacion(0, 0), estadoDePreparacion(3, 0),
    estadoDePreparacion(3, 2), estadoDePreparacion(3, 3)],
  ['CANCELADO', 'EN_COLA', 'PARCIALMENTE_LISTO', 'LISTO'])
})

test('El cobro calcula el vuelto en céntimos y exige aprobación para POS', () => {
  assert.deepEqual(validarCobro({ metodo: 'EFECTIVO', recibido: '50' }, '27.90'),
    { metodo: 'EFECTIVO', recibido: '50.00', vuelto: '22.10' })
  assert.throws(() => validarCobro({ metodo: 'POS' }, '27.90'), { motivo: 'ENTRADA' })
  assert.throws(() => validarCobro({ metodo: 'EFECTIVO', recibido: '20' }, '27.90'), { motivo: 'ENTRADA' })
})

test('El mesero recupera el comprobante POS de una cuenta sin volver a guardar el pago', async () => {
  const registro = {
    pagoAnterior: async () => ({ id: '4', metodo: 'POS' as const }),
    cuentaPendiente: async () => assert.fail('La cuenta ya se pagó'),
    guardarPago: async () => assert.fail('El pago es único'),
    cerrarAtencion: async () => assert.fail('La atención ya se cerró'),
    comprobante: async (id: string) => ({ id }),
  }
  assert.deepEqual(await pagarCuenta(registro, { actor: mesero, cuentaId: '2', cobro: { metodo: 'POS', aprobado: true } }),
    { id: '4' })
  await assert.rejects(pagarCuenta(registro, { actor: mesero, cuentaId: '2', cobro: { metodo: 'EFECTIVO', recibido: '20' } }),
    { motivo: 'PERMISO' })
})

test('El quinto PIN incorrecto bloquea solo esa pantalla durante cinco minutos', async () => {
  const ahora = new Date('2026-01-10T08:00:00Z')
  const resultado = await iniciarSesion({
    pantalla: async () => ({ fallos: 4, bloqueadaHasta: null }), identificar: async () => undefined,
    fijarBloqueo: async (fallos, hasta) => { assert.equal(fallos, 5); assert.equal(hasta?.toISOString(), '2026-01-10T08:05:00.000Z') },
    auditarFallo: async usuarioId => assert.equal(usuarioId, null),
    finalizarAnteriores: async () => assert.fail('No existe una sesión nueva'),
    abrir: async () => assert.fail('No existe una sesión nueva'),
  }, ahora)
  assert.equal(resultado.resultado, 'BLOQUEADA')
})
