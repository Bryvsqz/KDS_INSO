import type { Base, Datos, Sesion } from './core.ts'
import { auditar, centimos, exigir, soles } from './core.ts'
import { registrarComanda } from './aplicacion/comandas.ts'
import { marcarItemListo } from './aplicacion/cocina.ts'
import type { ComandaRegistrada, RegistroComandas } from './aplicacion/comandas.ts'
import { confirmarCarta, estadoDePreparacion, validarLineas } from './dominio/pedido.ts'
import type { Linea, LineaValidada, PlatoDisponible } from './dominio/pedido.ts'

export type { Linea } from './dominio/pedido.ts'
type Id = { id: string }
type Pedido = ComandaRegistrada

function consultarPlatos(datos: Datos, ids: string[]) {
  return datos.consultar<PlatoDisponible>(
    `SELECT p.id,p.nombre,e.id AS "estacionId",p.precio_vigente AS precio,
             p.activo AND p.disponible AND c.activa AND coalesce(e.activa,false) AS habilitado
       FROM kds.plato p JOIN kds.categoria c ON c.id=p.categoria_id
       LEFT JOIN kds.estacion_cocina e ON e.id=p.estacion_cocina_id
      WHERE p.id=ANY($1::bigint[])`, [ids],
  )
}

export async function validarCarta(datos: Datos, lineas: Linea[]) {
  validarLineas(lineas)
  return confirmarCarta(lineas, await consultarPlatos(datos, lineas.map(linea => linea.platoId)))
}

export function totalLineas(lineas: LineaValidada[]) {
  return soles(lineas.reduce((total, linea) => total + centimos(linea.precio) * linea.cantidad, 0))
}

type Origen = { canal: 'SALON'; atencionId: string } | { canal: 'PARA_LLEVAR'; alias: string } |
  { canal: 'DELIVERY'; plataforma: string; codigo: string }

export async function guardarPedido(datos: Datos, origen: Origen, lineas: LineaValidada[]) {
  const [pedido] = await datos.consultar<Pedido>(
    `INSERT INTO kds.pedido(canal,atencion_salon_id,alias_cliente,plataforma,codigo_app,total_registrado,hora_registro,hora_envio)
     VALUES ($1,$2,$3,$4,$5,$6,now(),now()) RETURNING id,numero,canal,estado,atencion_salon_id`,
    [
      origen.canal,
      origen.canal === 'SALON' ? origen.atencionId : null,
      origen.canal === 'PARA_LLEVAR' ? origen.alias : null,
      origen.canal === 'DELIVERY' ? origen.plataforma : null,
      origen.canal === 'DELIVERY' ? origen.codigo : null,
      origen.canal === 'DELIVERY' ? totalLineas(lineas) : null,
    ],
  )
  await datos.consultar(
    `INSERT INTO kds.item_pedido(pedido_id,plato_id,estacion_cocina_id,cantidad,precio_unitario_registrado,hora_envio)
       SELECT $1, plato, estacion, cantidad, precio, now()
       FROM unnest($2::bigint[],$3::bigint[],$4::integer[],$5::numeric[]) AS i(plato,estacion,cantidad,precio)`,
    [pedido.id, lineas.map(l => l.platoId), lineas.map(l => l.estacionId), lineas.map(l => l.cantidad), lineas.map(l => l.precio)],
  )
  return pedido
}

async function actualizarMesa(datos: Datos, atencionId: string) {
  const [atencion] = await datos.consultar<{ mesa_id: string }>(
    'SELECT mesa_id FROM kds.atencion_salon WHERE id=$1', [atencionId],
  )
  await datos.consultar(
    `UPDATE kds.atencion_salon a SET fin=now()
      WHERE a.id=$1 AND a.fin IS NULL
        AND NOT EXISTS (SELECT 1 FROM kds.cuenta c WHERE c.atencion_salon_id=a.id)
        AND NOT EXISTS (SELECT 1 FROM kds.pedido p WHERE p.atencion_salon_id=a.id AND p.estado<>'CANCELADO')`,
    [atencionId],
  )
  await datos.consultar(
    `UPDATE kds.mesa m SET estado=(
        SELECT (CASE
          WHEN bool_or(c.estado='GENERADA') THEN 'CUENTA_SOLICITADA'
          WHEN bool_or(p.estado IN ('EN_COLA','PARCIALMENTE_LISTO')) THEN 'CON_PEDIDO_EN_COCINA'
          WHEN bool_or(p.estado='LISTO') THEN 'PEDIDO_LISTO'
          WHEN bool_or(p.estado='SERVIDO') THEN 'ATENDIDA'
          ELSE 'LIBRE' END)::kds.estado_mesa
        FROM kds.atencion_salon a
        LEFT JOIN kds.cuenta c ON c.atencion_salon_id=a.id
        LEFT JOIN kds.pedido p ON p.atencion_salon_id=a.id
        WHERE a.mesa_id=m.id AND a.fin IS NULL
      ) WHERE m.id=$1`, [atencion.mesa_id],
  )
}

async function recalcularPedido(datos: Datos, pedido: Pedido) {
  const [resumen] = await datos.consultar<{ activos: number; listos: number }>(
    `SELECT count(*) FILTER (WHERE estado<>'CANCELADO')::int AS activos,
            count(*) FILTER (WHERE estado='LISTO')::int AS listos
       FROM kds.item_pedido WHERE pedido_id=$1`, [pedido.id],
  )
  const estado = estadoDePreparacion(resumen.activos, resumen.listos)

  await datos.consultar(
    `UPDATE kds.pedido SET estado=$2::kds.estado_preparacion,
          hora_listo=CASE WHEN $2::kds.estado_preparacion='LISTO' THEN now() END WHERE id=$1`,
    [pedido.id, estado],
  )
  if (pedido.atencion_salon_id) await actualizarMesa(datos, pedido.atencion_salon_id)
  return estado
}

function registroComandas(datos: Datos): RegistroComandas {
  return {
    async previa(solicitud) {
      const [previa] = await datos.consultar<Pedido & { coincide: boolean }>(
        `SELECT p.id,p.numero,p.canal,p.estado,p.atencion_salon_id,
                (r.mesa_id=$3 AND r.solicitud=$4::jsonb) AS coincide
           FROM kds.comanda_confirmada r JOIN kds.pedido p ON p.id=r.pedido_id
          WHERE r.operador_id=$1 AND r.referencia=$2`,
        [solicitud.usuarioId, solicitud.referencia, solicitud.mesaId, JSON.stringify(solicitud.lineas)],
      )
      if (previa) {
        const { coincide, ...comanda } = previa
        return { coincide, comanda }
      }
    },
    async estadoMesa(id) {
      const [mesa] = await datos.consultar<{ estado: string }>(
        'SELECT estado FROM kds.mesa WHERE id=$1 AND activa FOR UPDATE', [id],
      )
      return mesa?.estado
    },
    platos: ids => consultarPlatos(datos, ids),
    async abrirAtencion(mesaId) {
      const [existente] = await datos.consultar<Id>(
        'SELECT id FROM kds.atencion_salon WHERE mesa_id=$1 AND fin IS NULL', [mesaId],
      )
      if (existente) return existente.id
      const [nueva] = await datos.consultar<Id>(
        'INSERT INTO kds.atencion_salon(mesa_id,inicio) VALUES ($1,now()) RETURNING id', [mesaId],
      )
      return nueva.id
    },
    guardar: (atencionId, lineas) => guardarPedido(datos, { canal: 'SALON', atencionId }, lineas),
    actualizarMesa: atencionId => actualizarMesa(datos, atencionId),
    async registrarReferencia(solicitud, pedidoId) {
      await datos.consultar(`INSERT INTO kds.comanda_confirmada(operador_id,referencia,mesa_id,solicitud,pedido_id)
        VALUES ($1,$2,$3,$4,$5)`,
      [solicitud.usuarioId, solicitud.referencia, solicitud.mesaId, JSON.stringify(solicitud.lineas), pedidoId])
    },
    async auditar(actor, numero) {
      await auditar(datos, actor, 'REGISTRAR_PEDIDO_SALON', 'PEDIDO ' + numero)
    },
  }
}

export function pedidos(base: Base) {
  return {
    mesas: () => base.consultar('SELECT id,numero,capacidad,estado FROM kds.mesa WHERE activa ORDER BY numero'),
    carta: () => base.consultar(
      `SELECT p.id,p.nombre,p.precio_vigente AS precio,c.nombre AS categoria,e.nombre AS estacion,e.id AS estacion_id,
              (p.disponible AND c.activa AND coalesce(e.activa,false)) AS admisible,
              p.disponible,coalesce(e.activa,false) AS estacion_activa
         FROM kds.plato p JOIN kds.categoria c ON c.id=p.categoria_id
         LEFT JOIN kds.estacion_cocina e ON e.id=p.estacion_cocina_id
        WHERE p.activo AND c.activa ORDER BY c.id,p.id`,
    ),
    async preparacion(mesaId: string) {
      const [mesa] = await base.consultar(
        `SELECT m.id,m.numero,m.capacidad,m.estado,a.id AS atencion_id,
                c.id AS cuenta_id FROM kds.mesa m
          LEFT JOIN kds.atencion_salon a ON a.mesa_id=m.id AND a.fin IS NULL
          LEFT JOIN kds.cuenta c ON c.atencion_salon_id=a.id WHERE m.id=$1 AND m.activa`, [mesaId],
      )
      exigir(mesa, 'AUSENTE', 'La mesa no está activa.')
      const comandas = await base.consultar(
        `SELECT p.id,p.numero,p.estado,p.hora_envio,
                (SELECT jsonb_agg(jsonb_build_object(
                  'id',i.id::text,'plato',l.nombre,'estacion',e.nombre,'cantidad',i.cantidad,
                  'estado',i.estado,'precio',i.precio_unitario_registrado::text) ORDER BY i.id)
                 FROM kds.item_pedido i JOIN kds.plato l ON l.id=i.plato_id
                 JOIN kds.estacion_cocina e ON e.id=i.estacion_cocina_id WHERE i.pedido_id=p.id) AS items
           FROM kds.pedido p WHERE p.atencion_salon_id=$1 AND p.estado<>'CANCELADO'
          ORDER BY p.hora_envio DESC,p.id DESC`,
        [mesa.atencion_id],
      )
      return { mesa, comandas }
    },
    registrarSalon(actor: Sesion, mesaId: string, lineas: Linea[], referencia?: string) {
      return base.transaccion(datos => registrarComanda(registroComandas(datos), { actor, mesaId, lineas, referencia }))
    },
    cambiarItem(sesion: Sesion, id: string, cambio: { cantidad: number } | { cancelar: true }) {
      return base.transaccion(async datos => {
        const [fila] = await datos.consultar<Pedido & { estado_item: string; fin: Date | null }>(
          `SELECT p.*,i.estado AS estado_item,a.fin FROM kds.item_pedido i
            JOIN kds.pedido p ON p.id=i.pedido_id JOIN kds.atencion_salon a ON a.id=p.atencion_salon_id
           WHERE i.id=$1 AND p.canal='SALON'`, [id],
        )
        exigir(fila && !fila.fin && fila.estado_item === 'PENDIENTE', 'CONFLICTO', 'El ítem ya no está pendiente.')
        if ('cantidad' in cambio) {
          await datos.consultar('UPDATE kds.item_pedido SET cantidad=$2 WHERE id=$1', [id, cambio.cantidad])
          await auditar(datos, sesion, 'MODIFICAR_ITEM', 'ITEM ' + id)
          return { estado: fila.estado }
        }

        await datos.consultar("UPDATE kds.item_pedido SET estado='CANCELADO' WHERE id=$1", [id])
        const estado = await recalcularPedido(datos, fila)
        await auditar(datos, sesion, 'CANCELAR_ITEM', 'ITEM ' + id)
        return { estado }
      })
    },
    servir(sesion: Sesion, id: string) {
      return base.transaccion(async datos => {
        const [pedido] = await datos.consultar<Pedido>("SELECT * FROM kds.pedido WHERE id=$1 AND canal='SALON'", [id])
        exigir(pedido?.atencion_salon_id, 'AUSENTE', 'El pedido de salón no existe.')
        if (pedido.estado === 'SERVIDO') return { estado: pedido.estado }
        exigir(pedido.estado === 'LISTO', 'CONFLICTO', 'El pedido todavía no está listo.')
        await datos.consultar("UPDATE kds.pedido SET estado='SERVIDO',hora_servido=now() WHERE id=$1", [id])
        await actualizarMesa(datos, pedido.atencion_salon_id)
        await auditar(datos, sesion, 'SERVIR_PEDIDO', 'PEDIDO ' + pedido.numero)
        return { estado: 'SERVIDO' }
      })
    },
    estaciones: () => base.consultar('SELECT id,nombre FROM kds.estacion_cocina WHERE activa ORDER BY id'),
    cola(estacion: string) {
      return base.consultar(
        `SELECT i.id,p.id AS pedido_id,p.numero,p.canal,m.numero AS mesa,p.codigo_app,p.alias_cliente,
                i.cantidad,i.hora_envio,l.nombre AS plato,
                (p.canal<>'SALON' AND NOT EXISTS (
                  SELECT 1 FROM kds.item_pedido otro WHERE otro.pedido_id=p.id AND otro.estado='PENDIENTE' AND otro.id<>i.id
                )) AS empacar
           FROM kds.item_pedido i JOIN kds.pedido p ON p.id=i.pedido_id
           JOIN kds.plato l ON l.id=i.plato_id
           JOIN kds.estacion_cocina e ON e.id=i.estacion_cocina_id AND e.activa
           LEFT JOIN kds.atencion_salon a ON a.id=p.atencion_salon_id
           LEFT JOIN kds.mesa m ON m.id=a.mesa_id
          WHERE i.estacion_cocina_id=$1 AND i.estado='PENDIENTE'
          ORDER BY (p.canal='SALON'),i.hora_envio,i.id`, [estacion],
      )
    },
    avance(estacion: string, pedido: string) {
      return base.consultar(
        `SELECT e.id,e.nombre,count(*)::int AS total,
                count(*) FILTER (WHERE i.estado='LISTO')::int AS listos
           FROM kds.item_pedido i JOIN kds.estacion_cocina e ON e.id=i.estacion_cocina_id
          WHERE i.pedido_id=$2 AND i.estado<>'CANCELADO' AND EXISTS (
            SELECT 1 FROM kds.item_pedido mio WHERE mio.pedido_id=$2
             AND mio.estacion_cocina_id=$1 AND mio.estado='PENDIENTE'
          ) GROUP BY e.id ORDER BY e.id`, [estacion, pedido],
      )
    },
    listo(sesion: Sesion, id: string, estacion: string, empacado: boolean) {
      return base.transaccion(async datos => {
        const [pedido] = await datos.consultar<Pedido & { estado_item: string; requiere_empaque: boolean }>(
          `SELECT p.*,i.estado AS estado_item,
                  (p.canal<>'SALON' AND NOT EXISTS (
                    SELECT 1 FROM kds.item_pedido otro
                    WHERE otro.pedido_id=p.id AND otro.estado='PENDIENTE' AND otro.id<>i.id
                  )) AS requiere_empaque
             FROM kds.item_pedido i JOIN kds.pedido p ON p.id=i.pedido_id
             JOIN kds.estacion_cocina e ON e.id=i.estacion_cocina_id AND e.activa
            WHERE i.id=$1 AND i.estacion_cocina_id=$2`, [id, estacion],
        )
        return marcarItemListo({
          item: async () => pedido && { pendiente: pedido.estado_item === 'PENDIENTE', requiereEmpaque: pedido.requiere_empaque },
          async completar() {
            await datos.consultar("UPDATE kds.item_pedido SET estado='LISTO',hora_listo=now() WHERE id=$1", [id])
            const estado = await recalcularPedido(datos, pedido)
            await auditar(datos, sesion, 'MARCAR_ITEM_LISTO', 'ITEM ' + id)
            return estado
          },
        }, sesion, empacado)
      })
    },
    vigentes: () => base.consultar(
      `SELECT p.id,p.numero,p.canal,p.estado,p.hora_envio,p.hora_listo,p.alias_cliente,
              p.plataforma,p.codigo_app,coalesce(p.total_registrado,g.total) AS total,
              (SELECT jsonb_agg(jsonb_build_object(
                'id',i.id::text,'plato',l.nombre,'estacion',e.nombre,'cantidad',i.cantidad,'estado',i.estado
                ) ORDER BY e.id,i.id)
               FROM kds.item_pedido i JOIN kds.plato l ON l.id=i.plato_id
               JOIN kds.estacion_cocina e ON e.id=i.estacion_cocina_id
               WHERE i.pedido_id=p.id) AS items
         FROM kds.pedido p LEFT JOIN kds.pago g ON g.pedido_id=p.id
        WHERE p.canal<>'SALON' AND (p.hora_listo IS NULL OR p.hora_listo>now()-interval '60 minutes')
        ORDER BY (p.estado='LISTO'),p.hora_envio DESC`,
    ),
    anonimizar: () => base.consultar(
      `UPDATE kds.pedido SET alias_cliente=NULL
        WHERE canal='PARA_LLEVAR' AND alias_cliente IS NOT NULL AND hora_listo<=now()-interval '60 minutes'
        RETURNING id`,
    ),
  }
}
