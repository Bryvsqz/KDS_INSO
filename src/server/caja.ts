import { randomUUID } from 'node:crypto'
import type { Base, Datos, Sesion } from './core.ts'
import { auditar, centimos, exigir, soles } from './core.ts'
import { pagarCuenta } from './aplicacion/pagar-cuenta.ts'
import type { RegistroPagoSalon } from './aplicacion/pagar-cuenta.ts'
import { validarCobro } from './dominio/pago.ts'
import type { Cobro, CobroValidado, Metodo } from './dominio/pago.ts'
import type { Actor } from './dominio/reglas.ts'
import type { selladorCobro } from './respaldo-cobro.ts'
import type { Linea } from './pedidos.ts'
import { guardarPedido, totalLineas, validarCarta } from './pedidos.ts'

type Id = { id: string }
type Pago = Id & { total: string; metodo: Metodo; cuenta_id: string | null; pedido_id: string | null; fecha_hora: Date }
type Reserva = {
  alias: string
  cajero: string
  pantalla: string
  sesionId: string
  lineas: Awaited<ReturnType<typeof validarCarta>>
}
type ReservaActiva = { referencia: string; total: string; respaldo: string; cobro?: Cobro }
type CobroPendiente = { referencia: string; total: string; respaldo: string; metodo: Metodo; recibido: string | null }

async function detallePago(datos: Datos, id: string) {
  const [pago] = await datos.consultar(
    `SELECT g.*,c.numero,p.numero AS pedido_numero
       FROM kds.pago g JOIN kds.comprobante c ON c.pago_id=g.id
       LEFT JOIN kds.pedido p ON p.id=g.pedido_id WHERE g.id=$1`, [id],
  )
  exigir(pago, 'AUSENTE', 'No se encontró el comprobante.')
  const items = await detalleItems(datos, pago.cuenta_id, pago.pedido_id)
  return { ...pago, items }
}

function detalleItems(datos: Datos, cuenta: unknown, pedido: unknown = null) {
  return datos.consultar(
    `SELECT p.numero,l.nombre AS plato,i.cantidad,
            i.precio_unitario_registrado AS precio,i.cantidad*i.precio_unitario_registrado AS subtotal
       FROM kds.item_pedido i JOIN kds.pedido p ON p.id=i.pedido_id JOIN kds.plato l ON l.id=i.plato_id
      WHERE (p.cuenta_id=$1 OR p.id=$2) AND i.estado<>'CANCELADO' ORDER BY p.numero,i.id`, [cuenta, pedido],
  )
}

async function registrarPago(datos: Datos, sesion: Actor, cobro: CobroValidado, total: string, origen: {
  cuenta?: string; pedido?: string; referencia?: string
}) {
  const [pago] = await datos.consultar<Pago>(
    `INSERT INTO kds.pago(cuenta_id,pedido_id,operador_id,metodo,total,monto_recibido,vuelto,fecha_hora,referencia_captura)
     VALUES ($1,$2,$3,$4,$5,$6,$7,now(),$8) RETURNING *`,
    [
      origen.cuenta ?? null, origen.pedido ?? null, sesion.usuarioId, cobro.metodo, total,
      cobro.recibido, cobro.vuelto, origen.referencia ?? null,
    ],
  )
  await datos.consultar('INSERT INTO kds.comprobante(pago_id,fecha_hora) VALUES ($1,now())', [pago.id])
  await auditar(datos, sesion, 'REGISTRAR_PAGO', 'PAGO ' + pago.id)
  return pago
}

function registroPagoSalon(datos: Datos): RegistroPagoSalon<Awaited<ReturnType<typeof detallePago>>> {
  return {
    async pagoAnterior(id) {
      const [pago] = await datos.consultar<Pago>('SELECT id,metodo FROM kds.pago WHERE cuenta_id=$1', [id])
      return pago
    },
    async cuentaPendiente(id) {
      const [cuenta] = await datos.consultar<{ total: string; atencionId: string }>(
        `SELECT total,atencion_salon_id AS "atencionId" FROM kds.cuenta WHERE id=$1 AND estado='GENERADA'`, [id],
      )
      return cuenta
    },
    async guardarPago(actor, cuenta, cobro, total) {
      return (await registrarPago(datos, actor, cobro, total, { cuenta })).id
    },
    async cerrarAtencion(cuenta, atencion) {
      await datos.consultar("UPDATE kds.cuenta SET estado='PAGADA' WHERE id=$1", [cuenta])
      const [mesa] = await datos.consultar<{ mesa_id: string }>(
        'UPDATE kds.atencion_salon SET fin=now() WHERE id=$1 RETURNING mesa_id', [atencion],
      )
      await datos.consultar("UPDATE kds.mesa SET estado='LIBRE' WHERE id=$1", [mesa.mesa_id])
    },
    comprobante: pago => detallePago(datos, pago),
  }
}

async function buscarCobro(datos: Datos, sesion: Sesion, referencia?: string) {
  const [pendiente] = await datos.consultar<CobroPendiente>(
    `SELECT referencia,total,respaldo,metodo,recibido FROM kds.cobro_confirmado_pendiente
      WHERE operador_id=$1 AND pantalla_id=$2 AND ($3::uuid IS NULL OR referencia=$3::uuid)`,
    [sesion.usuarioId, sesion.pantallaId, referencia ?? null],
  )
  return pendiente
}

function cobroDeRegistro(pendiente: CobroPendiente): Cobro {
  return pendiente.metodo === 'POS' ? { metodo: 'POS', aprobado: true }
    : { metodo: 'EFECTIVO', recibido: pendiente.recibido ?? undefined }
}

async function pagoPorReferencia(datos: Datos, referencia: string, operador: string) {
  const [pago] = await datos.consultar<Id>(
    'SELECT id FROM kds.pago WHERE referencia_captura=$1 AND operador_id=$2', [referencia, operador],
  )
  return pago
}

async function resumenCierre(datos: Datos, corte: Date | string) {
  const pagos = await datos.consultar<Pago & { numero: string; pedido_numero: string | null }>(
    `SELECT g.id,g.total,g.metodo,g.cuenta_id,g.pedido_id,g.fecha_hora,c.numero,p.numero AS pedido_numero
       FROM kds.pago g JOIN kds.comprobante c ON c.pago_id=g.id
       LEFT JOIN kds.pedido p ON p.id=g.pedido_id
      WHERE g.cierre_caja_id IS NULL AND g.fecha_hora<=$1 ORDER BY g.fecha_hora DESC,g.id DESC`, [corte],
  )
  let efectivo = 0
  let pos = 0
  for (const pago of pagos) {
    if (pago.metodo === 'EFECTIVO') efectivo += centimos(pago.total)
    else pos += centimos(pago.total)
  }
  return { corte, pagos, efectivo: soles(efectivo), pos: soles(pos), total: soles(efectivo + pos) }
}

export function caja(base: Base, sellador: ReturnType<typeof selladorCobro>) {
  async function obtenerReserva(datos: Datos, sesion: Sesion, referencia?: string) {
    const [reserva] = await datos.consultar<ReservaActiva>(
      'SELECT referencia,total,respaldo FROM kds.reserva_cobro WHERE sesion_id=$1 AND ($2::uuid IS NULL OR referencia=$2::uuid)',
      [sesion.id, referencia ?? null],
    )
    return reserva
  }

  async function fijarCobro(sesion: Sesion, referencia: string, cobro: Cobro, copia?: string) {
    return base.transaccion(async datos => {
      const previo = await pagoPorReferencia(datos, referencia, sesion.usuarioId)
      if (previo) return previo
      const pendiente = await buscarCobro(datos, sesion)
      if (pendiente) {
        exigir(pendiente.referencia === referencia, 'CONFLICTO', 'Registra primero el otro cobro confirmado de esta pantalla.')
        return
      }
      const [abandonado] = await datos.consultar('SELECT 1 FROM kds.cobro_abandonado WHERE referencia=$1', [referencia])
      const guardada = await obtenerReserva(datos, sesion, referencia)
      const reserva = sellador.abrir<Reserva>(referencia, guardada?.respaldo ?? copia)
      exigir(!abandonado && reserva?.cajero === sesion.usuarioId && reserva.pantalla === sesion.pantallaId &&
        reserva.sesionId === sesion.id, 'CONFLICTO', 'Verifica el cobro anterior. Su captura ya no está disponible en esta sesión.')
      const total = totalLineas(reserva.lineas)
      const validado = validarCobro(cobro, total)
      const estaciones = [...new Set(reserva.lineas.map(l => l.estacionId))]
      const activas = await datos.consultar('SELECT id FROM kds.estacion_cocina WHERE activa AND id=ANY($1::bigint[])', [estaciones])
      exigir(estaciones.length === activas.length, 'CONFLICTO', 'Una estación de este cobro se desactivó. Verifica el pago pendiente con administración.')
      await datos.consultar(
        `INSERT INTO kds.cobro_confirmado_pendiente(referencia,operador_id,pantalla_id,metodo,recibido,total,estaciones,respaldo)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [referencia, sesion.usuarioId, sesion.pantallaId, validado.metodo, validado.recibido, total,
          estaciones, sellador.sellar(referencia, reserva)],
      )
      await auditar(datos, sesion, 'CONFIRMAR_COBRO_PARA_LLEVAR', referencia)
    })
  }

  return {
    async cuenta(id: string) {
      const [cuenta] = await base.consultar(
        `SELECT c.*,m.numero AS mesa,g.id AS pago_id,b.numero AS comprobante
           FROM kds.cuenta c JOIN kds.atencion_salon a ON a.id=c.atencion_salon_id
           JOIN kds.mesa m ON m.id=a.mesa_id LEFT JOIN kds.pago g ON g.cuenta_id=c.id
           LEFT JOIN kds.comprobante b ON b.pago_id=g.id WHERE c.id=$1`, [id],
      )
      exigir(cuenta, 'AUSENTE', 'No se encontró la cuenta.')
      return { ...cuenta, items: await detalleItems(base, id) }
    },
    cuentasPendientes: () => base.consultar(
      `SELECT c.id,c.total,c.hora_generacion,m.numero AS mesa
         FROM kds.cuenta c JOIN kds.atencion_salon a ON a.id=c.atencion_salon_id
         JOIN kds.mesa m ON m.id=a.mesa_id WHERE c.estado='GENERADA' ORDER BY c.hora_generacion`,
    ),
    generar(sesion: Sesion, mesa: string) {
      return base.transaccion(async datos => {
        const [atencion] = await datos.consultar<Id & { estado: string }>(
          `SELECT a.id,m.estado FROM kds.atencion_salon a JOIN kds.mesa m ON m.id=a.mesa_id
            WHERE m.id=$1 AND a.fin IS NULL AND m.activa`, [mesa],
        )
        exigir(atencion, 'CONFLICTO', 'La mesa no tiene una atención abierta.')
        const [existente] = await datos.consultar<Id>(
          'SELECT id FROM kds.cuenta WHERE atencion_salon_id=$1', [atencion.id],
        )
        if (existente) return existente
        exigir(atencion.estado === 'ATENDIDA', 'CONFLICTO', 'Sirve todos los pedidos de esta atención antes de generar la cuenta.')
        const [nueva] = await datos.consultar<Id>(
          `INSERT INTO kds.cuenta(atencion_salon_id,total,hora_generacion)
             SELECT $1,sum(i.cantidad*i.precio_unitario_registrado),now()
               FROM kds.pedido p JOIN kds.item_pedido i ON i.pedido_id=p.id
              WHERE p.atencion_salon_id=$1 AND p.estado='SERVIDO' AND i.estado<>'CANCELADO'
             RETURNING id`, [atencion.id],
        )
        await datos.consultar("UPDATE kds.pedido SET cuenta_id=$2 WHERE atencion_salon_id=$1 AND estado='SERVIDO'",
          [atencion.id, nueva.id])
        await datos.consultar("UPDATE kds.mesa SET estado='CUENTA_SOLICITADA' WHERE id=$1", [mesa])
        await auditar(datos, sesion, 'GENERAR_CUENTA', 'CUENTA ' + nueva.id)
        return nueva
      })
    },
    cobrarCuenta(sesion: Sesion, id: string, cobro: Cobro) {
      return base.transaccion(datos => pagarCuenta(registroPagoSalon(datos), { actor: sesion, cuentaId: id, cobro }))
    },
    reservar(sesion: Sesion, alias: string, lineas: Linea[], esperado: string) {
      return base.transaccion(async datos => {
        exigir(!await obtenerReserva(datos, sesion), 'CONFLICTO', 'Ya hay un cobro en curso.')
        exigir(!await buscarCobro(datos, sesion), 'CONFLICTO', 'Completa primero el registro del cobro que ya confirmaste.')
        const items = await validarCarta(datos, lineas)
        const total = totalLineas(items)
        exigir(total === esperado, 'CONFLICTO', 'El precio de la carta cambió. Revisa el total antes de cobrar.')
        const referencia = randomUUID()
        const reserva = { alias, cajero: sesion.usuarioId, pantalla: sesion.pantallaId, sesionId: sesion.id, lineas: items }
        const respaldo = sellador.sellar(referencia, reserva)
        await datos.consultar(
          'INSERT INTO kds.reserva_cobro(referencia,sesion_id,total,estaciones,respaldo) VALUES ($1,$2,$3,$4,$5)',
          [referencia, sesion.id, total, [...new Set(items.map(item => item.estacionId))], respaldo],
        )
        return { referencia, total, respaldo }
      })
    },
    async reservaActiva(sesion: Sesion): Promise<ReservaActiva | null> {
      const pendiente = await buscarCobro(base, sesion)
      if (pendiente) return { referencia: pendiente.referencia, total: pendiente.total, respaldo: pendiente.respaldo,
        cobro: cobroDeRegistro(pendiente) }
      return await obtenerReserva(base, sesion) ?? null
    },
    async liberarReservas(sesiones: string[]) {
      if (sesiones.length) await base.consultar('DELETE FROM kds.reserva_cobro WHERE sesion_id=ANY($1::bigint[])', [sesiones])
    },
    async abandonar(sesion: Sesion, referencia: string) {
      await base.transaccion(async datos => {
        exigir(!await buscarCobro(datos, sesion, referencia), 'CONFLICTO', 'Este cobro ya se confirmó. Reanuda su registro.')
        exigir(await obtenerReserva(datos, sesion, referencia), 'CONFLICTO', 'El cobro ya no está disponible en esta pantalla.')
        await datos.consultar('DELETE FROM kds.reserva_cobro WHERE referencia=$1', [referencia])
        await datos.consultar('INSERT INTO kds.cobro_abandonado(referencia) VALUES ($1) ON CONFLICT DO NOTHING', [referencia])
      })
    },
    async estacionReservada(estacion: string, datos: Datos) {
      const [confirmada] = await datos.consultar(
        `SELECT 1 FROM kds.cobro_confirmado_pendiente WHERE $1::bigint=ANY(estaciones)
         UNION ALL SELECT 1 FROM kds.reserva_cobro r JOIN kds.sesion s ON s.id=r.sesion_id
           WHERE s.fin IS NULL AND s.ultima_actividad>now()-interval '15 minutes'
             AND $1::bigint=ANY(r.estaciones) LIMIT 1`, [estacion],
      )
      return Boolean(confirmada)
    },
    async cobrarLlevar(sesion: Sesion, referencia: string, cobro: Cobro, respaldo?: string) {
      const pagoAnterior = await fijarCobro(sesion, referencia, cobro, respaldo)
      if (pagoAnterior) return detallePago(base, pagoAnterior.id)
      return base.transaccion(async datos => {
        const existente = await pagoPorReferencia(datos, referencia, sesion.usuarioId)
        if (existente) return detallePago(datos, existente.id)
        const pendiente = await buscarCobro(datos, sesion, referencia)
        exigir(pendiente, 'CONFLICTO', 'No se encontró el cobro pendiente de registro.')
        const reserva = sellador.abrir<Reserva>(referencia, pendiente.respaldo)
        exigir(reserva, 'CONFLICTO', 'El servidor no pudo leer la captura. Verifica el cobro con administración.')
        const pedido = await guardarPedido(datos, { canal: 'PARA_LLEVAR', alias: reserva.alias }, reserva.lineas)
        const validado = validarCobro(cobroDeRegistro(pendiente), pendiente.total)
        const pago = await registrarPago(datos, sesion, validado, pendiente.total, { pedido: pedido.id, referencia })
        await auditar(datos, sesion, 'REGISTRAR_PEDIDO_PARA_LLEVAR', 'PEDIDO ' + pedido.numero)
        await datos.consultar('DELETE FROM kds.cobro_confirmado_pendiente WHERE referencia=$1', [referencia])
        await datos.consultar('DELETE FROM kds.reserva_cobro WHERE referencia=$1', [referencia])
        return detallePago(datos, pago.id)
      })
    },
    delivery(sesion: Sesion, plataforma: string, codigo: string, lineas: Linea[], esperado: string) {
      return base.transaccion(async datos => {
        const [previo] = await datos.consultar(
          `SELECT id,numero FROM kds.pedido WHERE canal='DELIVERY'
            AND lower(plataforma)=lower($1) AND lower(codigo_app)=lower($2)`, [plataforma, codigo],
        )
        if (previo) return previo
        const items = await validarCarta(datos, lineas)
        exigir(totalLineas(items) === esperado, 'CONFLICTO', 'La carta cambió. Revisa el total antes de confirmar.')
        const pedido = await guardarPedido(datos, { canal: 'DELIVERY', plataforma, codigo }, items)
        await auditar(datos, sesion, 'REGISTRAR_DELIVERY', 'PEDIDO ' + pedido.numero)
        return pedido
      })
    },
    resumen: () => resumenCierre(base, new Date()),
    cerrar(sesion: Sesion, corte: string, ids: string[]) {
      return base.transaccion(async datos => {
        exigir(new Date(corte) <= new Date(), 'ENTRADA', 'El corte debe ser anterior o igual a la hora actual.')
        const resumen = await resumenCierre(datos, corte)
        exigir(resumen.pagos.length === ids.length && resumen.pagos.every((p, i) => p.id === ids[i]), 'CONFLICTO', 'Los pagos cambiaron. Consulta el nuevo resumen antes de confirmar.')
        const [cierre] = await datos.consultar<Id>(
          `INSERT INTO kds.cierre_caja(cajero_id,hora_corte,fecha_hora,total_efectivo,total_pos)
            VALUES ($1,$2,now(),$3,$4) RETURNING id`, [sesion.usuarioId, corte, resumen.efectivo, resumen.pos],
        )
        await datos.consultar('UPDATE kds.pago SET cierre_caja_id=$1 WHERE id=ANY($2::bigint[])', [cierre.id, ids])
        await auditar(datos, sesion, 'CERRAR_CAJA', 'CIERRE ' + cierre.id)
        return cierre
      })
    },
    async comprobarCobro(sesion: Sesion, referencia: string) {
      const pago = await pagoPorReferencia(base, referencia, sesion.usuarioId)
      return pago ? detallePago(base, pago.id) : null
    },
  }
}
