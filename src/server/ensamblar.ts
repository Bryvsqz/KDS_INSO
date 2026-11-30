import { acceso, seguridad } from './acceso.ts'
import { caja } from './caja.ts'
import { configuracion } from './configuracion.ts'
import type { Base } from './core.ts'
import { pedidos } from './pedidos.ts'
import { reportar } from './reportes.ts'
import type { TipoReporte } from './reportes.ts'
import { selladorCobro } from './respaldo-cobro.ts'

export function ensamblarKds(base: Base, secreto: string) {
  const crypto = seguridad(secreto)
  const comandas = pedidos(base)
  const cobros = caja(base, selladorCobro(secreto))
  return {
    crypto,
    comandas,
    cobros,
    sesiones: acceso(base, crypto),
    catalogo: configuracion(base, crypto, cobros.estacionReservada),
    reportes: (tipo: TipoReporte, desde: string, hasta: string) => reportar(base, tipo, desde, hasta),
    async permitirIntento(ip: string) {
      const [resultado] = await base.consultar<{ cantidad: number }>(
        `INSERT INTO kds.intentos_acceso_red AS intentos(huella,ventana,cantidad) VALUES ($1,now(),1)
         ON CONFLICT (huella) DO UPDATE SET
           ventana=CASE WHEN intentos.ventana<=now()-interval '1 minute' THEN now() ELSE intentos.ventana END,
           cantidad=CASE WHEN intentos.ventana<=now()-interval '1 minute' THEN 1 ELSE least(intentos.cantidad+1,81) END
         RETURNING cantidad`, [crypto.huella('red:' + ip)],
      )
      return resultado.cantidad <= 80
    },
    async comprobar() { await base.consultar('SELECT 1 FROM kds.migracion LIMIT 1') },
  }
}
export type ServiciosKds = ReturnType<typeof ensamblarKds>
