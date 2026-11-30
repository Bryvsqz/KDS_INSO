import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'
import { cargarDatosPresentacion } from '../scripts/datos-presentacion.ts'
import { baseTemporal } from '../scripts/pglite.ts'
import { ensamblarKds } from '../src/server/ensamblar.ts'
import { apiKds } from '../src/server/http.ts'
import type { ServiciosKds } from '../src/server/ensamblar.ts'
import { Cliente } from './soporte/cliente.ts'

async function instancia(servicios: ServiciosKds) {
  const opciones = { origen: 'http://127.0.0.1', origenes: [] as string[] }
  const servidor = createServer(apiKds(servicios, opciones))
  servidor.listen(0, '127.0.0.1')
  await once(servidor, 'listening')
  const origen = 'http://127.0.0.1:' + (servidor.address() as AddressInfo).port
  opciones.origenes.push(origen)
  return {
    cliente: new Cliente(origen),
    async cerrar() {
      const cierre = once(servidor, 'close')
      servidor.close()
      servidor.closeAllConnections()
      await cierre
    },
  }
}

test('Instancias separadas de la API comparten sesión, reserva, cobro y límite de acceso', async t => {
  const conexion = await baseTemporal()
  const secreto = 'secreto-exclusivo-para-probar-varias-instancias'
  await cargarDatosPresentacion(conexion.base, secreto)
  const servicios = ensamblarKds(conexion.base, secreto)
  const primera = await instancia(servicios)
  const segunda = await instancia(ensamblarKds(conexion.base, secreto))
  t.after(async () => {
    await Promise.all([primera.cerrar(), segunda.cerrar()])
    await conexion.cerrar()
  })

  const { cliente: caja } = primera
  const { cliente: otraInstancia } = segunda
  await caja.ingresar('333333')
  for (const [clave, valor] of caja.cookies) otraInstancia.cookies.set(clave, valor)
  const sesion = await otraInstancia.pedir<{ consultaPeriodica: boolean }>('/sesion')
  assert.equal(sesion.consultaPeriodica, true)

  const captura = { alias: 'Prueba entre instancias', total: '27.90', lineas: [{ platoId: '1', cantidad: 1 }] }
  const primeraReserva = await caja.pedir<{ referencia: string }>('/caja/reservas', 'POST', captura)
  assert.equal((await otraInstancia.pedir<{ referencia: string }>('/caja/reservas')).referencia, primeraReserva.referencia)
  await otraInstancia.pedir('/caja/reservas/' + primeraReserva.referencia, 'DELETE')
  assert.equal(await caja.pedir('/caja/reservas'), null)

  const reserva = await otraInstancia.pedir<{ referencia: string }>('/caja/reservas', 'POST', captura)
  const pago = await caja.pedir<{ numero: string }>('/caja/reservas/' + reserva.referencia + '/pagos', 'POST',
    { metodo: 'EFECTIVO', recibido: '30' })
  assert.equal((await otraInstancia.pedir<{ numero: string }>('/caja/reservas/' + reserva.referencia + '/pago')).numero, pago.numero)
  assert.equal(await otraInstancia.pedir('/caja/reservas'), null)
  const [intentos] = await conexion.base.consultar<{ cantidad: number }>('SELECT cantidad FROM kds.intentos_acceso_red')
  assert.equal(intentos.cantidad, 1)
  await conexion.base.consultar('SELECT kds.mantenimiento_nube()')
})
