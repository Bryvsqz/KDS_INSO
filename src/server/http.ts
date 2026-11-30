import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import type { IncomingMessage } from 'node:http'
import { resolve } from 'node:path'
import express from 'express'
import type { ErrorRequestHandler, Request, Response } from 'express'
import { WebSocket, WebSocketServer } from 'ws'
import { z } from 'zod'
import { exigir, permitir, roles } from './core.ts'
import type { Rol, Sesion } from './core.ts'
import { ErrorRegla } from './dominio/reglas.ts'
import type { Motivo } from './dominio/reglas.ts'
import type { ServiciosKds } from './ensamblar.ts'

const id = z.string().regex(/^[1-9]\d{0,18}$/).refine(v => BigInt(v) <= 9223372036854775807n)
const texto = z.string().trim().min(1).max(120)
const pin = z.string().regex(/^\d{6}$/, 'Ingresa los seis dígitos del PIN.')
const dinero = z.string().regex(/^\d{1,10}(\.\d{1,2})?$/).transform(v => Number(v).toFixed(2))
const cantidad = z.number().int().min(1).max(999)
const lineas = z.array(z.object({ platoId: id, cantidad, estacionId: id.optional(), precio: dinero.optional() })).min(1).max(100)
const cobro = z.discriminatedUnion('metodo', [
  z.object({ metodo: z.literal('POS'), aprobado: z.literal(true) }),
  z.object({ metodo: z.literal('EFECTIVO'), recibido: dinero }),
])
const categorias = z.object({ nombre: texto, activa: z.boolean() })
const mesa = z.object({ numero: z.number().int().min(1).max(9999), capacidad: cantidad, activa: z.boolean() })
const plato = z.object({
  nombre: texto, activo: z.boolean(), precio: dinero.refine(v => Number(v) > 0),
  categoriaId: id, estacionId: id.nullable(),
})
const usuario = z.object({ nombre: texto, rol: z.enum(roles), activo: z.boolean(), pin: pin.optional() })
const adminTipos = z.enum(['usuarios', 'categorias', 'platos', 'mesas', 'estaciones'])
const encargadoCaja = ['MESERO', 'CAJERO'] as const
const estadoError: Record<Motivo, number> = { ENTRADA: 400, SESION: 401, PERMISO: 403, AUSENTE: 404, CONFLICTO: 409, OCUPADO: 503 }

function cookie(peticion: IncomingMessage, nombre: string) {
  return peticion.headers.cookie?.split(/;\s*/).find(valor => valor.startsWith(nombre + '='))?.slice(nombre.length + 1)
}

type OpcionesHttp = { origen: string; presentacion?: boolean; nube?: boolean; origenes?: string[] }

function prepararHttp(servicios: ServiciosKds, opciones: OpcionesHttp) {
  const app = express()
  const servidor = createServer(app)
  const wss = new WebSocketServer({ noServer: true, maxPayload: 1024 })
  const autenticadas = new Map<WebSocket, string>()
  const { crypto, sesiones, comandas, cobros, catalogo } = servicios
  const cookieConfig = { httpOnly: true, secure: opciones.origen.startsWith('https:'), sameSite: 'strict' as const }
  const idSesion = (r: IncomingMessage) => crypto.leer('sesion', cookie(r, 'kds_sesion'))
  const pantalla = (r: IncomingMessage) => crypto.leer('pantalla', cookie(r, 'kds_pantalla'))
  const autenticar = (r: IncomingMessage) => sesiones.sesion(idSesion(r), pantalla(r))

  function publicar() {
    for (const ws of autenticadas.keys()) {
      if (ws.readyState === WebSocket.OPEN) ws.send('cambio')
    }
  }

  function cerrarConexiones(ids: string[]) {
    for (const [ws, id] of autenticadas) {
      if (ids.includes(id)) ws.close(4001, 'Sesion finalizada')
    }
  }

  function terminal(req: Request, res: Response) {
    const actual = pantalla(req)
    if (actual) return actual
    const nueva = randomUUID()
    res.cookie('kds_pantalla', crypto.firmar('pantalla', nueva), { ...cookieConfig, maxAge: 365 * 24 * 3600_000 })
    return nueva
  }

  app.disable('x-powered-by')
  if (opciones.nube) app.set('trust proxy', 1)
  app.use('/api', (req, res, next) => {
    res.set('Cache-Control', 'no-store')
    res.set('X-Content-Type-Options', 'nosniff')
    if (req.method !== 'GET' && req.method !== 'HEAD')
      exigir(req.get('origin') === opciones.origen || opciones.origenes?.includes(req.get('origin') ?? ''),
        'PERMISO', 'Origen de la solicitud inválido.')
    next()
  })
  app.use('/api', express.json({ limit: '32kb' }))
  app.get('/api/salud', async (_req, res) => {
    await servicios.comprobar()
    res.json({ estado: 'disponible' })
  })

  app.get('/api/sesion', async (req, res) => {
    const estado = await sesiones.estado(terminal(req, res), idSesion(req))
    res.json({ ...estado, presentacion: opciones.presentacion === true, consultaPeriodica: opciones.nube === true })
  })

  // Además del bloqueo de la pantalla, se limita la creación de intentos desde un mismo origen de red.
  const ventanas = new Map<string, { inicio: number; intentos: number }>()
  app.post('/api/sesion', async (req, res) => {
    const datos = z.object({ pin }).parse(req.body)
    const clave = req.ip ?? ''
    const ahora = Date.now()
    const anterior = ventanas.get(clave)
    const ventana = anterior && ahora - anterior.inicio < 60_000 ? anterior : { inicio: ahora, intentos: 0 }
    let permitido: boolean
    if (opciones.nube) permitido = await servicios.permitirIntento(clave)
    else {
      ventana.intentos++
      ventanas.set(clave, ventana)
      permitido = ventana.intentos <= 80
    }
    if (!permitido) return res.status(429).json({ mensaje: 'Demasiados intentos. Espera un minuto.' })
    const resultado = await sesiones.iniciar(terminal(req, res), datos.pin)
    if (resultado.resultado === 'INGRESO') {
      cerrarConexiones(resultado.cerradas)
      await cobros.liberarReservas(resultado.cerradas)
      res.cookie('kds_sesion', crypto.firmar('sesion', resultado.sesion.id), cookieConfig)
      return res.json(resultado.sesion)
    }
    return res.status(resultado.resultado === 'BLOQUEADA' ? 423 : 401)
      .json({ mensaje: 'No se pudo iniciar sesión.', bloqueadaHasta: resultado.bloqueadaHasta })
  })

  type Accion = (req: Request, sesion: Sesion) => unknown
  function ruta(metodo: 'get' | 'post' | 'patch' | 'delete', url: string, roles: readonly Rol[], accion: Accion, cambio = false) {
    app[metodo]('/api' + url, async (req, res) => {
      const sesion = await autenticar(req)
      exigir(sesion, 'SESION', 'La sesión terminó. Ingresa tu PIN.')
      if (roles.length) permitir(sesion, ...roles)
      const resultado = await accion(req, sesion)
      if (cambio) publicar()
      res.json(resultado ?? null)
    })
  }

  app.delete('/api/sesion', async (req, res) => {
    const sesion = await autenticar(req)
    if (sesion) {
      await sesiones.cerrar(sesion)
      cerrarConexiones([sesion.id])
      await cobros.liberarReservas([sesion.id])
    }
    res.clearCookie('kds_sesion', cookieConfig).json(null)
  })
  ruta('post', '/actividad', [], (_, s) => sesiones.actividad(s))
  ruta('get', '/mesas', ['MESERO'], () => comandas.mesas())
  ruta('get', '/carta', ['MESERO', 'CAJERO', 'COCINERO'], () => comandas.carta())
  ruta('get', '/mesas/:id/preparacion', ['MESERO'], r => comandas.preparacion(id.parse(r.params.id)))
  ruta('post', '/mesas/:id/pedidos', ['MESERO'], (r, s) =>
    comandas.registrarSalon(s, id.parse(r.params.id), z.object({ lineas }).parse(r.body).lineas,
      z.uuid().optional().parse(r.get('Idempotency-Key'))), true)
  ruta('patch', '/items/:id', ['MESERO'], (r, s) =>
    comandas.cambiarItem(s, id.parse(r.params.id),
      z.union([z.object({ cantidad }), z.object({ cancelar: z.literal(true) })]).parse(r.body)), true)
  ruta('post', '/pedidos/:id/servir', ['MESERO'], (r, s) => comandas.servir(s, id.parse(r.params.id)), true)
  ruta('post', '/mesas/:id/cuentas', ['MESERO'], (r, s) => cobros.generar(s, id.parse(r.params.id)), true)
  ruta('get', '/cuentas/:id', encargadoCaja, r => cobros.cuenta(id.parse(r.params.id)))
  ruta('get', '/cuentas', ['CAJERO'], () => cobros.cuentasPendientes())
  ruta('post', '/cuentas/:id/pagos', encargadoCaja, (r, s) =>
    cobros.cobrarCuenta(s, id.parse(r.params.id), cobro.parse(r.body)), true)

  ruta('get', '/estaciones', ['COCINERO'], () => comandas.estaciones())
  ruta('get', '/estaciones/:id/cola', ['COCINERO'], r => comandas.cola(id.parse(r.params.id)))
  ruta('get', '/estaciones/:id/avance/:pedido', ['COCINERO'], r =>
    comandas.avance(id.parse(r.params.id), id.parse(r.params.pedido)))
  ruta('post', '/estaciones/:id/items/:item/listo', ['COCINERO'], (r, s) =>
    comandas.listo(s, id.parse(r.params.item), id.parse(r.params.id),
      z.object({ empacado: z.boolean() }).parse(r.body).empacado), true)
  ruta('patch', '/platos/:id/disponibilidad', ['COCINERO'], (r, s) =>
    catalogo.disponibilidad(s, id.parse(r.params.id), z.object({ disponible: z.boolean() }).parse(r.body).disponible), true)

  ruta('get', '/pedidos-vigentes', encargadoCaja, () => comandas.vigentes())
  ruta('get', '/caja/reservas', ['CAJERO'], (_, s) => cobros.reservaActiva(s))
  ruta('post', '/caja/reservas', ['CAJERO'], (r, s) => {
    const body = z.object({ alias: texto, lineas, total: dinero }).parse(r.body)
    return cobros.reservar(s, body.alias, body.lineas, body.total)
  })
  ruta('delete', '/caja/reservas/:ref', ['CAJERO'], (r, s) => cobros.abandonar(s, z.uuid().parse(r.params.ref)))
  ruta('post', '/caja/reservas/:ref/pagos', ['CAJERO'], (r, s) =>
    cobros.cobrarLlevar(s, z.uuid().parse(r.params.ref), cobro.parse(r.body),
      z.object({ respaldo: z.string().max(22000).optional() }).parse(r.body).respaldo), true)
  ruta('get', '/caja/reservas/:ref/pago', ['CAJERO'], (r, s) => cobros.comprobarCobro(s, z.uuid().parse(r.params.ref)))
  ruta('post', '/caja/delivery', ['CAJERO'], (r, s) => {
    const body = z.object({ plataforma: texto, codigo: texto, lineas, total: dinero, pagado: z.literal(true) }).parse(r.body)
    return cobros.delivery(s, body.plataforma, body.codigo, body.lineas, body.total)
  }, true)
  ruta('get', '/caja/cierre', ['CAJERO'], () => cobros.resumen())
  ruta('post', '/caja/cierre', ['CAJERO'], (r, s) => {
    const body = z.object({ corte: z.iso.datetime(), pagos: z.array(id) }).parse(r.body)
    return cobros.cerrar(s, body.corte, body.pagos)
  }, true)

  ruta('get', '/admin/:tipo', ['ADMINISTRADOR'], r => catalogo.listar(adminTipos.parse(r.params.tipo)))
  async function guardarAdmin(r: Request, s: Sesion) {
    const tipo = adminTipos.parse(r.params.tipo)
    const registro = id.optional().parse(r.params.id) ?? null
    switch (tipo) {
      case 'usuarios': {
        const resultado = await catalogo.usuario(s, registro, usuario.parse(r.body))
        cerrarConexiones(resultado.sesionesCerradas)
        await cobros.liberarReservas(resultado.sesionesCerradas)
        return { id: resultado.id }
      }
      case 'categorias': return catalogo.categoria(s, registro, categorias.parse(r.body))
      case 'estaciones': return catalogo.estacion(s, registro, categorias.parse(r.body))
      case 'platos': return catalogo.plato(s, registro, plato.parse(r.body))
      case 'mesas': return catalogo.mesa(s, registro, mesa.parse(r.body))
    }
  }
  ruta('post', '/admin/:tipo', ['ADMINISTRADOR'], guardarAdmin, true)
  ruta('patch', '/admin/:tipo/:id', ['ADMINISTRADOR'], guardarAdmin, true)
  ruta('get', '/reportes/:tipo', ['ADMINISTRADOR'], r => {
    const tipo = z.enum(['ventas', 'tiempos', 'canales']).parse(r.params.tipo)
    const { desde, hasta } = z.object({ desde: z.iso.date(), hasta: z.iso.date() }).parse(r.query)
    return servicios.reportes(tipo, desde, hasta)
  })

  app.use('/api', (_req, res) => res.status(404).json({ mensaje: 'Operación desconocida.' }))
  const errores: ErrorRequestHandler = (error, _req, res, _next) => {
    if (error instanceof ErrorRegla) {
      res.status(estadoError[error.motivo]).json({ mensaje: error.message })
    } else if (error instanceof z.ZodError) {
      res.status(400).json({ mensaje: error.issues[0]?.message.startsWith('Ingresa')
        ? error.issues[0].message : 'Revisa los datos ingresados.' })
    } else if (error.code === '23505') {
      res.status(409).json({ mensaje: 'Ya existe un registro con esos datos.' })
    } else if (error.code === '23514' || error.code === '23503') {
      console.error('Regla PostgreSQL:', error.constraint)
      res.status(409).json({ mensaje: 'No se pudo confirmar la operación. Actualiza y vuelve a intentarlo.' })
    } else if (error.status === 400 || error.status === 413) {
      res.status(error.status).json({ mensaje: 'La solicitud tiene un formato o tamaño inválido.' })
    } else {
      console.error(error)
      res.status(500).json({ mensaje: 'Ocurrió un error en el servidor.' })
    }
  }
  app.use(errores)
  if (opciones.nube) return { app, servidor }
  app.use(express.static(resolve('dist')))
  app.get(/.*/, (_req, res) => res.sendFile(resolve('dist/index.html')))

  servidor.on('upgrade', async (req, socket, head) => {
    try {
      const sesion = req.url === '/eventos' && req.headers.origin === opciones.origen && await autenticar(req)
      if (!sesion || socket.destroyed) return socket.destroy()
      wss.handleUpgrade(req, socket, head, ws => {
        autenticadas.set(ws, sesion.id)
        ws.on('close', () => autenticadas.delete(ws))
        ws.on('error', () => ws.terminate())
        ws.send('conectado')
      })
    } catch {
      socket.destroy()
    }
  })

  let procesando = false
  const tareas = setInterval(async () => {
    if (procesando) return
    procesando = true
    try {
      const vencidas = await sesiones.expirar()
      cerrarConexiones(vencidas)
      await cobros.liberarReservas(vencidas)
      if ((await comandas.anonimizar()).length) publicar()
      for (const [ip, ventana] of ventanas) {
        if (Date.now() - ventana.inicio > 60_000) ventanas.delete(ip)
      }
    } catch (error) {
      console.error('Tareas programadas:', error)
    } finally {
      procesando = false
    }
  }, 15_000)
  tareas.unref()
  const pulsos = setInterval(() => {
    for (const ws of autenticadas.keys()) if (ws.readyState === WebSocket.OPEN) ws.send('pulso')
  }, 2000)
  pulsos.unref()
  servidor.on('close', () => {
    clearInterval(tareas)
    clearInterval(pulsos)
    for (const ws of autenticadas.keys()) ws.terminate()
    wss.close()
  })
  return { app, servidor }
}

export function servidorKds(servicios: ServiciosKds, opciones: OpcionesHttp) {
  return prepararHttp(servicios, opciones).servidor
}

export function apiKds(servicios: ServiciosKds, opciones: OpcionesHttp) {
  return prepararHttp(servicios, { ...opciones, nube: true }).app
}
