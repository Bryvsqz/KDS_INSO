import type { Datos } from './core.ts'
import { exigir } from './core.ts'

export type TipoReporte = 'ventas' | 'tiempos' | 'canales'

export function reportar(datos: Datos, tipo: TipoReporte, desde: string, hasta: string) {
  exigir(desde <= hasta, 'ENTRADA', 'La fecha inicial debe ser anterior o igual a la final.')
  const periodo = `WITH periodo AS (
    SELECT $1::date::timestamp AT TIME ZONE 'America/Lima' AS inicio,
           ($2::date+1)::timestamp AT TIME ZONE 'America/Lima' AS fin
  ) `

  switch (tipo) {
    case 'ventas':
      return datos.consultar(periodo + `
        SELECT CASE WHEN g.cuenta_id IS NOT NULL THEN 'SALON' ELSE 'PARA_LLEVAR' END AS canal,
                g.metodo::text, count(*)::int AS cantidad,sum(g.total) AS total
          FROM kds.pago g, periodo f WHERE g.fecha_hora>=f.inicio AND g.fecha_hora<f.fin
         GROUP BY 1,2
        UNION ALL
        SELECT 'DELIVERY','EXTERNO',count(*)::int,sum(p.total_registrado)
          FROM kds.pedido p,periodo f
         WHERE p.canal='DELIVERY' AND p.estado<>'CANCELADO' AND p.hora_registro>=f.inicio AND p.hora_registro<f.fin
        HAVING count(*)>0`, [desde, hasta])
    case 'tiempos':
      return datos.consultar(periodo + `
        SELECT p.numero,p.canal,l.nombre AS plato,e.nombre AS estacion,
               extract(epoch FROM p.hora_listo-p.hora_envio)::int AS segundos_pedido,
               extract(epoch FROM i.hora_listo-i.hora_envio)::int AS segundos_item
          FROM kds.pedido p JOIN kds.item_pedido i ON i.pedido_id=p.id
          JOIN kds.plato l ON l.id=i.plato_id JOIN kds.estacion_cocina e ON e.id=i.estacion_cocina_id,periodo f
         WHERE i.estado='LISTO' AND p.estado IN ('LISTO','SERVIDO') AND p.hora_listo>=f.inicio AND p.hora_listo<f.fin
         ORDER BY p.hora_listo,p.numero,i.id`, [desde, hasta])
    case 'canales':
      return datos.consultar(periodo + `
        SELECT p.canal,count(*)::int AS cantidad,sum(t.total) AS total
          FROM kds.pedido p CROSS JOIN LATERAL (
            SELECT sum(i.cantidad*i.precio_unitario_registrado) AS total FROM kds.item_pedido i
             WHERE i.pedido_id=p.id AND i.estado<>'CANCELADO'
          ) t,periodo f WHERE p.estado<>'CANCELADO' AND p.hora_envio>=f.inicio AND p.hora_envio<f.fin
         GROUP BY p.canal ORDER BY p.canal`, [desde, hasta])
  }
}
