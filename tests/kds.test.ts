import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cargarDatosPresentacion } from '../scripts/datos-presentacion.ts'
import { baseTemporal } from '../scripts/pglite.ts'
import { pedidos } from '../src/server/pedidos.ts'
import { apiTemporal, Cliente, esperarMensaje } from './soporte/cliente.ts'

type Fila = { id: string; numero: string }
type Comprobante = Fila & { total: string; vuelto: string | null }
const hoyLima = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Lima', dateStyle: 'short' }).format(new Date())

test('KDS aplica el esquema PostgreSQL y completa los recorridos de los cuatro roles', async t => {
  const { base, cerrar } = await baseTemporal()
  const secreto = 'secreto-de-pruebas-para-el-sistema-kds'
  await cargarDatosPresentacion(base, secreto)
  const api = await apiTemporal(base, secreto)
  t.after(async () => {
    await api.cerrar()
    await cerrar()
  })

  const [mesero, cocinero, cajero, admin, bloqueado] = Array.from({ length: 5 }, () => new Cliente(api.origen))

  await t.test('autenticación, permisos y bloqueo por pantalla', async () => {
    const cuentas = [[mesero, '111111', 'MESERO'], [cocinero, '222222', 'COCINERO'],
      [cajero, '333333', 'CAJERO'], [admin, '444444', 'ADMINISTRADOR']] as const
    for (const [cliente, pin, rol] of cuentas) {
      assert.equal((await cliente.ingresar(pin)).rol, rol)
    }
    await mesero.pedir('/admin/usuarios', 'GET', undefined, 403)
    await bloqueado.pedir('/mesas', 'GET', undefined, 401)
    await bloqueado.pedir('/sesion')
    await bloqueado.pedir('/sesion', 'POST', { pin: '12' }, 400)
    for (let i = 0; i < 4; i++) await bloqueado.pedir('/sesion', 'POST', { pin: '000000' }, 401)
    const r = await bloqueado.pedir<{ bloqueadaHasta: string }>('/sesion', 'POST', { pin: '000000' }, 423)
    assert.ok(Date.parse(r.bloqueadaHasta) > Date.now())
    await bloqueado.pedir('/sesion', 'POST', { pin: '111111' }, 423)
    assert.equal((await mesero.pedir<Fila[]>('/mesas')).length, 12)
  })

  await t.test('salón y cocina: invalidación en vivo, edición, servicio, cuenta y POS idempotente', async () => {
    const ws = cocinero.conectar()
    try {
      await esperarMensaje(ws, 'conectado')
      const evento = esperarMensaje(ws, 'cambio')
      const pedido = await mesero.pedir<Fila>('/mesas/8/pedidos', 'POST', { lineas: [{ platoId: '1', cantidad: 1 }, { platoId: '4', cantidad: 1 }] })
      await evento
      const [pollo] = await cocinero.pedir<Fila[]>('/estaciones/1/cola')
      const [papas] = await cocinero.pedir<Fila[]>('/estaciones/2/cola')
      const avance = await cocinero.pedir<{ total: number; listos: number }[]>('/estaciones/1/avance/' + pedido.id)
      assert.deepEqual(avance.map(e => [e.total, e.listos]), [[1, 0], [1, 0]])
      await mesero.pedir('/items/' + pollo.id, 'PATCH', { cantidad: 2 })
      await mesero.pedir('/items/' + papas.id, 'PATCH', { cancelar: true })
      await cocinero.pedir('/estaciones/2/items/' + pollo.id + '/listo', 'POST', { empacado: false }, 409)
      await cocinero.pedir('/estaciones/1/items/' + pollo.id + '/listo', 'POST', { empacado: false })
      await mesero.pedir('/items/' + pollo.id, 'PATCH', { cantidad: 3 }, 409)
      await mesero.pedir('/pedidos/' + pedido.id + '/servir', 'POST')
      const cuenta = await mesero.pedir<Fila>('/mesas/8/cuentas', 'POST')
      assert.equal((await mesero.pedir<Fila>('/mesas/8/cuentas', 'POST')).id, cuenta.id)
      await cajero.pedir('/cuentas/' + cuenta.id + '/pagos', 'POST', { metodo: 'POS', aprobado: true }, 403)
      const pago = await mesero.pedir<Comprobante>('/cuentas/' + cuenta.id + '/pagos', 'POST', { metodo: 'POS', aprobado: true })
      assert.equal(pago.total, '55.80')
      assert.equal((await mesero.pedir<Comprobante>('/cuentas/' + cuenta.id + '/pagos', 'POST', { metodo: 'POS', aprobado: true })).numero, pago.numero)
      const [mesa] = await base.consultar("SELECT estado FROM kds.mesa WHERE numero=8")
      assert.equal(mesa.estado, 'LIBRE')
    } finally { ws.close() }
  })

  await t.test('caja: aprobación atómica, reintento, orden prioritario, cierre y reportes', async () => {
    const lineas = [{ platoId: '1', cantidad: 1 }]
    await cajero.pedir('/caja/reservas', 'POST', { alias: 'Camila', lineas, total: '2' }, 409)
    const reserva = await cajero.pedir<{ referencia: string }>('/caja/reservas', 'POST', { alias: 'Camila', lineas, total: '27.90' })
    assert.equal((await cajero.pedir<{ referencia: string }>('/caja/reservas')).referencia, reserva.referencia)
    assert.deepEqual(await cajero.pedir('/pedidos-vigentes'), [])
    const pagoRuta = '/caja/reservas/' + reserva.referencia + '/pagos'
    await cajero.pedir(pagoRuta, 'POST', { metodo: 'EFECTIVO', recibido: '20' }, 400)
    assert.deepEqual(await cajero.pedir('/pedidos-vigentes'), [])
    const pago = await cajero.pedir<Comprobante>(pagoRuta, 'POST', { metodo: 'EFECTIVO', recibido: '50' })
    assert.equal(pago.vuelto, '22.10')
    assert.equal(await cajero.pedir('/caja/reservas'), null)
    assert.equal((await cajero.pedir<Comprobante>(pagoRuta, 'POST', { metodo: 'EFECTIVO', recibido: '50' })).id, pago.id)
    await cajero.pedir('/caja/delivery', 'POST', { plataforma: 'App prueba', codigo: 'DD-01', lineas, total: '27.90', pagado: true })
    await mesero.pedir('/mesas/9/pedidos', 'POST', { lineas })
    const cola = await cocinero.pedir<(Fila & { canal: string })[]>('/estaciones/1/cola')
    assert.deepEqual(cola.map(p => p.canal), ['PARA_LLEVAR', 'DELIVERY', 'SALON'])
    const listo = '/estaciones/1/items/' + cola[0].id + '/listo'
    await cocinero.pedir(listo, 'POST', { empacado: false }, 409)
    await cocinero.pedir(listo, 'POST', { empacado: true })
    const vigentes = await mesero.pedir<{ canal: string; items: { estacion: string; estado: string }[] }[]>('/pedidos-vigentes')
    assert.deepEqual(vigentes.find(p => p.canal === 'PARA_LLEVAR')?.items.map(i => [i.estacion, i.estado]), [['Parrilla', 'LISTO']])
    const resumen = await cajero.pedir<{ corte: string; pagos: Fila[]; total: string }>('/caja/cierre')
    assert.equal(resumen.total, '83.70')
    const body = { corte: resumen.corte, pagos: resumen.pagos.map(p => p.id) }
    await cajero.pedir('/caja/cierre', 'POST', body)
    await cajero.pedir('/caja/cierre', 'POST', body, 409)
    const hoy = hoyLima()
    const ventas = await admin.pedir<{ canal: string; total: string }[]>('/reportes/ventas?desde=' + hoy + '&hasta=' + hoy)
    assert.deepEqual(Object.fromEntries(ventas.map(v => [v.canal, v.total])), { SALON: '55.80', PARA_LLEVAR: '27.90', DELIVERY: '27.90' })
    const tiempos = await admin.pedir<{ numero: string; segundos_item: number }[]>('/reportes/tiempos?desde=' + hoy + '&hasta=' + hoy)
    assert.ok(tiempos.length && tiempos.every(tiempo => tiempo.segundos_item >= 0))
    const canales = await admin.pedir<{ canal: string; cantidad: number }[]>('/reportes/canales?desde=' + hoy + '&hasta=' + hoy)
    assert.deepEqual(Object.fromEntries(canales.map(c => [c.canal, c.cantidad])), { SALON: 2, PARA_LLEVAR: 1, DELIVERY: 1 })
  })

  await t.test('caja consulta y cobra una cuenta de salón en efectivo', async () => {
    const pedido = await mesero.pedir<Fila>('/mesas/10/pedidos', 'POST', { lineas: [{ platoId: '4', cantidad: 1 }] })
    const [pendiente] = await cocinero.pedir<Fila[]>('/estaciones/2/cola')
    await cocinero.pedir('/estaciones/2/items/' + pendiente.id + '/listo', 'POST', { empacado: false })
    await mesero.pedir('/pedidos/' + pedido.id + '/servir', 'POST')
    const cuenta = await mesero.pedir<Fila>('/mesas/10/cuentas', 'POST')
    const cuentas = await cajero.pedir<Fila[]>('/cuentas')
    assert.ok(cuentas.some(pendiente => pendiente.id === cuenta.id))
    const pago = await cajero.pedir<Comprobante>('/cuentas/' + cuenta.id + '/pagos', 'POST', { metodo: 'EFECTIVO', recibido: '10' })
    assert.equal(pago.vuelto, '0.50')
  })

  await t.test('administración: PIN único, último administrador, disponibilidad y auditoría', async () => {
    await admin.pedir('/admin/usuarios', 'POST', { nombre: 'Duplicado', rol: 'MESERO', activo: true, pin: '111111' }, 409)
    await admin.pedir('/admin/usuarios/4', 'PATCH', { nombre: 'Lucía Paredes', rol: 'ADMINISTRADOR', activo: false }, 409)
    await admin.pedir('/admin/estaciones/1', 'PATCH', { nombre: 'Parrilla', activa: false }, 409)
    await cocinero.pedir('/platos/1/disponibilidad', 'PATCH', { disponible: false })
    await mesero.pedir('/mesas/8/pedidos', 'POST', { lineas: [{ platoId: '1', cantidad: 1 }] }, 409)
    await mesero.pedir('/sesion', 'DELETE')
    await mesero.pedir('/mesas', 'GET', undefined, 401)
    const [auditoria] = await base.consultar("SELECT count(*)::int AS total FROM kds.registro_auditoria WHERE resultado='PIN_INCORRECTO'")
    assert.equal(auditoria.total, 5)
  })

  await t.test('administración gestiona usuarios, categorías, carta, mesas y estaciones', async () => {
    const usuario = { nombre: 'Nuevo mesero', rol: 'MESERO', activo: true, pin: '456123' }
    const creado = await admin.pedir<Fila>('/admin/usuarios', 'POST', usuario)
    await admin.pedir('/admin/usuarios/' + creado.id, 'PATCH', { nombre: 'Mesero actualizado', rol: 'MESERO', activo: false })
    await admin.pedir('/admin/usuarios/1', 'PATCH', { nombre: 'Otra persona', rol: 'MESERO', activo: true, pin: '456123' }, 409)
    await admin.pedir('/admin/usuarios/' + creado.id, 'PATCH', { nombre: 'Mesero actualizado', rol: 'MESERO', activo: true })
    const nuevoMesero = new Cliente(admin.origen)
    await nuevoMesero.pedir('/sesion')
    const usuarioReactivado = await nuevoMesero.pedir<{ nombre: string }>('/sesion', 'POST', { pin: usuario.pin })
    assert.equal(usuarioReactivado.nombre, 'Mesero actualizado')

    const categoria = await admin.pedir<Fila>('/admin/categorias', 'POST', { nombre: 'Postres', activa: true })
    const estacion = await admin.pedir<Fila>('/admin/estaciones', 'POST', { nombre: 'Horno', activa: true })
    const datos = { nombre: 'Tarta', activo: true, precio: '14.50', categoriaId: categoria.id, estacionId: null }
    const plato = await admin.pedir<Fila>('/admin/platos', 'POST', datos)
    await admin.pedir('/admin/platos/' + plato.id, 'PATCH', { ...datos, estacionId: estacion.id })
    const carta = await nuevoMesero.pedir<{ id: string; admisible: boolean }[]>('/carta')
    assert.equal(carta.find(p => p.id === plato.id)?.admisible, true)
    await admin.pedir('/admin/categorias/' + categoria.id, 'PATCH', { nombre: 'Postres', activa: false }, 409)
    await admin.pedir('/admin/estaciones/' + estacion.id, 'PATCH', { nombre: 'Horno', activa: false }, 409)
    await admin.pedir('/admin/platos/' + plato.id, 'PATCH', { ...datos, activo: false })
    await admin.pedir('/admin/categorias/' + categoria.id, 'PATCH', { nombre: 'Postres', activa: false })
    await admin.pedir('/admin/estaciones/' + estacion.id, 'PATCH', { nombre: 'Horno', activa: false })

    const mesa = await admin.pedir<Fila>('/admin/mesas', 'POST', { numero: 18, capacidad: 4, activa: true })
    assert.ok((await nuevoMesero.pedir<Fila[]>('/mesas')).some(fila => fila.id === mesa.id))
    await admin.pedir('/admin/mesas/' + mesa.id, 'PATCH', { numero: 18, capacidad: 6, activa: false })
    assert.ok(!(await nuevoMesero.pedir<Fila[]>('/mesas')).some(fila => fila.id === mesa.id))
  })

  await t.test('el alias de un pedido vencido se borra aunque su historial se conserva', async () => {
    const id = await base.transaccion(async datos => {
      const [pedido] = await datos.consultar<Fila>(
        `INSERT INTO kds.pedido(canal,estado,hora_registro,hora_envio,hora_listo,alias_cliente)
         VALUES ('PARA_LLEVAR','LISTO',now()-interval '65 minutes',now()-interval '65 minutes',
           now()-interval '62 minutes','Alias vencido') RETURNING id`,
      )
      await datos.consultar(`INSERT INTO kds.item_pedido(pedido_id,plato_id,estacion_cocina_id,cantidad,
        precio_unitario_registrado,estado,hora_envio,hora_listo) VALUES ($1,1,1,1,27.90,'LISTO',
          now()-interval '65 minutes',now()-interval '62 minutes')`, [pedido.id])
      const [pago] = await datos.consultar<Fila>(`INSERT INTO kds.pago(pedido_id,operador_id,metodo,total,
        fecha_hora,referencia_captura) VALUES ($1,3,'POS',27.90,now()-interval '65 minutes','prueba-alias') RETURNING id`,
      [pedido.id])
      await datos.consultar("INSERT INTO kds.comprobante(pago_id,fecha_hora) VALUES ($1,now()-interval '65 minutes')", [pago.id])
      return pedido.id
    })
    const pedidosVigentes = await cajero.pedir<Fila[]>('/pedidos-vigentes')
    assert.ok(!pedidosVigentes.some(pedido => pedido.id === id))
    await pedidos(base).anonimizar()
    const [pedido] = await base.consultar('SELECT alias_cliente,estado FROM kds.pedido WHERE id=$1', [id])
    assert.deepEqual(pedido, { alias_cliente: null, estado: 'LISTO' })
  })
})
