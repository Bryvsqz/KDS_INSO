import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { test } from 'node:test'
import { cargarDatosPresentacion } from '../scripts/datos-presentacion.ts'
import { abrirPostgresLocal } from '../scripts/postgres-local.ts'
import type { Base } from '../src/server/core.ts'
import { ensamblarKds } from '../src/server/ensamblar.ts'
import { apiTemporal, Cliente, esperarMensaje } from './soporte/cliente.ts'
import type { WebSocket } from 'ws'

async function puertoLibre() {
  const servidor = createServer()
  servidor.listen(0, '127.0.0.1')
  await once(servidor, 'listening')
  const puerto = (servidor.address() as AddressInfo).port
  await new Promise<void>(res => servidor.close(() => res()))
  return puerto
}

async function borrarTemporal(directorio: string) {
  assert.equal(dirname(resolve(directorio)), resolve(tmpdir()))
  assert.match(basename(directorio), /^kds-postgres-/)
  await rm(directorio, { recursive: true, force: true, maxRetries: 4 })
}

type Id = { id: string }
type Reserva = { referencia: string; total: string; respaldo: string; cobro?: { metodo: 'POS'; aprobado: true } }
type Comprobante = { id: string; numero: string; total: string; vuelto: string }
type Preparacion = { comandas: { id: string; items: { id: string; cantidad: number }[] }[] }
const registrar = { lineas: [{ platoId: '1', cantidad: 1 }] }
const secreto = 'secreto-local-exclusivo-para-las-pruebas-kds'

test('PostgreSQL nativo mantiene pedidos y permite reanudar un cobro tras fallar y reiniciar', async t => {
  const directorio = await mkdtemp(join(tmpdir(), 'kds-postgres-'))
  t.after(() => borrarTemporal(directorio))
  const opciones = { directorio, puerto: await puertoLibre(), clave: randomBytes(20).toString('hex') }
  let conexion = await abrirPostgresLocal(opciones)
  let api: Awaited<ReturnType<typeof apiTemporal>> | undefined
  let fallo = true
  const interrumpible: Base = {
    consultar: conexion.base.consultar,
    transaccion: trabajo => conexion.base.transaccion(datos => trabajo({
      async consultar(sql, valores) {
        if (fallo && sql.startsWith('INSERT INTO kds.pedido(') && valores?.[0] === 'PARA_LLEVAR') {
          fallo = false
          const error = new Error('Interrupción simulada después de confirmar el cobro')
          throw Object.assign(error, { code: '23514', constraint: 'interrupcion_de_prueba' })
        }
        return datos.consultar(sql, valores)
      },
    })),
  }

  try {
    await cargarDatosPresentacion(conexion.base, secreto)
    api = await apiTemporal(interrumpible, secreto)
    const cajero = new Cliente(api.origen)
    const mesero = new Cliente(api.origen)
    await Promise.all([cajero.ingresar('333333'), mesero.ingresar('111111')])
    const uuid = randomUUID()
    const [primera, repetida] = await Promise.all([
      mesero.pedir<Id>('/mesas/8/pedidos', 'POST', registrar, 200, uuid),
      mesero.pedir<Id>('/mesas/8/pedidos', 'POST', registrar, 200, uuid),
    ])
    assert.equal(primera.id, repetida.id)
    await mesero.pedir('/mesas/9/pedidos', 'POST', registrar, 409, uuid)

    const reserva = await cajero.pedir<Reserva>('/caja/reservas', 'POST', { alias: 'Prueba de reinicio', ...registrar, total: '27.90' })
    assert.deepEqual(await cajero.pedir('/pedidos-vigentes'), [])
    const ruta = '/caja/reservas/' + reserva.referencia
    const cobrar = { metodo: 'EFECTIVO', recibido: '30.00', respaldo: reserva.respaldo }
    await cajero.pedir(ruta + '/pagos', 'POST', cobrar, 409)
    assert.ok((await cajero.pedir<Reserva>('/caja/reservas')).cobro)
    assert.equal(await cajero.pedir(ruta + '/pago'), null)
    assert.deepEqual(await cajero.pedir('/pedidos-vigentes'), [])

    const puertoApi = api.puerto
    await api.cerrar()
    api = undefined
    await conexion.cerrar()
    conexion = await abrirPostgresLocal(opciones)
    api = await apiTemporal(conexion.base, secreto, puertoApi)
    const atencion = await mesero.pedir<Preparacion>('/mesas/8/preparacion')
    assert.deepEqual(atencion.comandas.map(p => p.id), [primera.id])

    const [pago, reintento] = await Promise.all([
      cajero.pedir<Comprobante>(ruta + '/pagos', 'POST', cobrar),
      cajero.pedir<Comprobante>(ruta + '/pagos', 'POST', cobrar),
    ])
    assert.equal(pago.numero, reintento.numero)
    assert.equal(pago.vuelto, '2.10')
    assert.equal((await cajero.pedir<Comprobante>(ruta + '/pago')).numero, pago.numero)
    assert.equal(await cajero.pedir('/caja/reservas'), null)
    const [confirmados] = await conexion.base.consultar<{ cantidad: number }>(
      "SELECT count(*)::int AS cantidad FROM kds.pedido WHERE canal='PARA_LLEVAR'",
    )
    assert.equal(confirmados.cantidad, 1)
  } finally {
    await api?.cerrar()
    await conexion.cerrar()
  }
})

test('20 terminales con 50 pedidos activos reciben y consultan el cambio, y recuperan el estado al reconectar', async t => {
  const directorio = await mkdtemp(join(tmpdir(), 'kds-postgres-'))
  t.after(() => borrarTemporal(directorio))
  const conexion = await abrirPostgresLocal({
    directorio, puerto: await puertoLibre(), clave: randomBytes(20).toString('hex'),
  })
  await cargarDatosPresentacion(conexion.base, secreto)
  const api = await apiTemporal(conexion.base, secreto)
  const clientes = Array.from({ length: 20 }, () => new Cliente(api.origen))
  const actores = clientes.map((cliente, indice) => ({ cliente, cocina: indice === 19 }))
  const mesero = clientes[0]
  const cocinero = clientes[19]
  const sockets: WebSocket[] = []
  try {
    await Promise.all(actores.map(({ cliente, cocina }) => cliente.ingresar(cocina ? '222222' : '111111')))
    for (let pedido = 0; pedido < 50; pedido++) await mesero.pedir('/mesas/1/pedidos', 'POST', registrar)
    const cola = await cocinero.pedir<(Id & { cantidad: number })[]>('/estaciones/1/cola')
    assert.equal(cola.length, 50)
    const objetivo = cola[0].id

    for (const cliente of clientes) sockets.push(cliente.conectar())
    await Promise.all(sockets.map(socket => esperarMensaje(socket, 'conectado')))
    async function comprobarCantidad(actor: typeof actores[number], cantidad: number) {
      if (actor.cocina) {
        const datos = await actor.cliente.pedir<(Id & { cantidad: number })[]>('/estaciones/1/cola')
        assert.equal(datos.find(i => i.id === objetivo)?.cantidad, cantidad)
      } else {
        const datos = await actor.cliente.pedir<Preparacion>('/mesas/1/preparacion')
        const item = datos.comandas.flatMap(p => p.items).find(i => i.id === objetivo)
        assert.equal(item?.cantidad, cantidad)
      }
    }

    const muestras: number[] = []
    for (const cantidad of [2, 3, 4, 5, 6]) {
      const inicio = performance.now()
      const observaciones = sockets.map(async (socket, indice) => {
        await esperarMensaje(socket, 'cambio')
        await comprobarCantidad(actores[indice], cantidad)
        muestras.push(performance.now() - inicio)
      })
      await mesero.pedir('/items/' + objetivo, 'PATCH', { cantidad })
      await Promise.all(observaciones)
    }
    muestras.sort((a, b) => a - b)
    const percentil95 = muestras[Math.ceil(muestras.length * 0.95) - 1]
    t.diagnostic('Propagación p95 local: ' + Math.round(percentil95) + ' ms (' + muestras.length + ' observaciones)')
    assert.ok(percentil95 <= 3000)

    sockets[0].terminate()
    const inicio = performance.now()
    const recuperada = mesero.conectar()
    sockets[0] = recuperada
    await esperarMensaje(recuperada, 'conectado')
    await comprobarCantidad(actores[0], 6)
    const reconexion = performance.now() - inicio
    t.diagnostic('Reconexión de la terminal: ' + Math.round(reconexion) + ' ms')
    assert.ok(reconexion <= 5000)

    const terminar = '/estaciones/1/items/' + objetivo + '/listo'
    const resultados = await Promise.all([
      cocinero.solicitar(terminar, 'POST', { empacado: false }),
      cocinero.solicitar(terminar, 'POST', { empacado: false }),
    ])
    assert.deepEqual(resultados.map(r => r.estado).sort(), [200, 409])

    const sesionVencida = await clientes[1].pedir<{ sesion: { id: string } }>('/sesion')
    await conexion.base.consultar(`UPDATE kds.sesion SET inicio=now()-interval '18 minutes',
      ultima_actividad=now()-interval '16 minutes' WHERE id=$1`, [sesionVencida.sesion.id])
    await clientes[1].pedir('/mesas', 'GET', undefined, 401)
    const servicios = ensamblarKds(conexion.base, secreto)
    assert.ok((await servicios.sesiones.expirar()).includes(sesionVencida.sesion.id))
    const [auditoria] = await conexion.base.consultar(
      "SELECT resultado FROM kds.registro_auditoria WHERE accion='CERRAR_SESION' AND resultado='INACTIVIDAD'",
    )
    assert.ok(auditoria)
  } finally {
    for (const socket of sockets) socket.terminate()
    await api.cerrar()
    await conexion.cerrar()
  }
})
