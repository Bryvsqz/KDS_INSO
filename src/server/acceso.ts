import { createHmac, randomBytes, pbkdf2, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import type { Base, Datos, Rol, Sesion } from './core.ts'
import { auditar, exigir } from './core.ts'
import { inactividadMs, iniciarSesion } from './aplicacion/acceso.ts'
import type { Identidad, RegistroAcceso } from './aplicacion/acceso.ts'

const derivar = promisify(pbkdf2)

function iguales(a: string, b: string) {
  const izquierda = Buffer.from(a)
  const derecha = Buffer.from(b)
  return izquierda.length === derecha.length && timingSafeEqual(izquierda, derecha)
}

export function seguridad(secreto: string) {
  if (secreto.length < 32) throw new Error('Configura KDS_SECRET con al menos 32 caracteres.')
  const firma = (uso: string, valor: string) =>
    createHmac('sha256', secreto).update(uso + ':' + valor).digest('base64url')
  const derivarPin = async (pin: string, salt: string) =>
    (await derivar(firma('derivar-pin', pin), salt, 600_000, 32, 'sha256')).toString('hex')

  return {
    firmar(uso: string, valor: string) {
      return valor + '.' + firma(uso, valor)
    },
    leer(uso: string, token?: string) {
      const [valor, mac, extra] = (token ?? '').split('.')
      return valor && mac && !extra && iguales(mac, firma(uso, valor)) ? valor : undefined
    },
    huella(pin: string) {
      return firma('localizar-pin', pin)
    },
    async crearPin(pin: string) {
      const salt = randomBytes(24).toString('hex')
      const hash = await derivarPin(pin, salt)
      return { salt, hash: firma('localizar-pin', pin) + ':' + hash }
    },
    async verificarPin(pin: string, salt: string, guardado: string) {
      const hash = await derivarPin(pin, salt)
      return iguales(guardado, firma('localizar-pin', pin) + ':' + hash)
    },
  }
}
export type Seguridad = ReturnType<typeof seguridad>

type UsuarioPin = { id: string; nombre: string; rol: Rol; activo: boolean; hash_pin: string; salt_pin: string }

export async function buscarPin(datos: Datos, crypto: Seguridad, pin: string) {
  const [usuario] = await datos.consultar<UsuarioPin>(
    "SELECT id,nombre,rol,activo,hash_pin,salt_pin FROM kds.usuario WHERE split_part(hash_pin,':',1)=$1",
    [crypto.huella(pin)],
  )
  const coincide = await crypto.verificarPin(pin, usuario?.salt_pin ?? 'usuario-no-encontrado', usuario?.hash_pin ?? '')
  return coincide ? usuario : undefined
}

function registroAcceso(datos: Datos, pantalla: string, candidato?: UsuarioPin): RegistroAcceso {
  return {
    async pantalla() {
      await datos.consultar('INSERT INTO kds.pantalla(id) VALUES ($1) ON CONFLICT DO NOTHING', [pantalla])
      const [datosPantalla] = await datos.consultar<{ fallos_consecutivos: number; bloqueada_hasta: Date | null }>(
        'SELECT fallos_consecutivos,bloqueada_hasta FROM kds.pantalla WHERE id=$1 FOR UPDATE', [pantalla],
      )
      return { fallos: datosPantalla.fallos_consecutivos, bloqueadaHasta: datosPantalla.bloqueada_hasta }
    },
    async identificar() {
      if (!candidato) return
      const [usuario] = await datos.consultar<Identidad>(
        'SELECT id,nombre,rol,activo FROM kds.usuario WHERE id=$1 AND hash_pin=$2', [candidato.id, candidato.hash_pin],
      )
      return usuario
    },
    async fijarBloqueo(fallos, hasta) {
      await datos.consultar('UPDATE kds.pantalla SET fallos_consecutivos=$2,bloqueada_hasta=$3 WHERE id=$1',
        [pantalla, fallos, hasta])
    },
    async auditarFallo(usuarioId, ahora) {
      await datos.consultar(
        `INSERT INTO kds.registro_auditoria(usuario_id,pantalla_id,fecha_hora,accion,resultado)
         VALUES ($1,$2,$3,'INICIAR_SESION',$4)`,
        [usuarioId, pantalla, ahora, usuarioId ? 'USUARIO_INACTIVO' : 'PIN_INCORRECTO'],
      )
    },
    async finalizarAnteriores(ahora) {
      const anteriores = await datos.consultar<Pick<Sesion, 'id' | 'usuarioId' | 'pantallaId'>>(
        `UPDATE kds.sesion SET fin=greatest($2,ultima_actividad) WHERE pantalla_id=$1 AND fin IS NULL
          RETURNING id,usuario_id AS "usuarioId",pantalla_id AS "pantallaId"`, [pantalla, ahora],
      )
      for (const anterior of anteriores) await auditar(datos, anterior, 'CERRAR_SESION', 'NUEVO_ACCESO')
      return anteriores
    },
    async abrir(usuario, ahora) {
      const [nueva] = await datos.consultar<{ id: string }>(
        'INSERT INTO kds.sesion(usuario_id,pantalla_id,inicio,ultima_actividad) VALUES ($1,$2,$3,$3) RETURNING id',
        [usuario.id, pantalla, ahora],
      )
      const sesion: Sesion = { id: nueva.id, usuarioId: usuario.id, pantallaId: pantalla,
        ultimaActividad: ahora, nombre: usuario.nombre, rol: usuario.rol }
      await auditar(datos, sesion, 'INICIAR_SESION')
      return sesion
    },
  }
}

export function acceso(base: Base, crypto: Seguridad) {
  async function sesion(id: string | undefined, pantalla: string | undefined) {
    if (!id || !pantalla) return
    const [actual] = await base.consultar<Sesion>(
      `SELECT s.id,s.usuario_id AS "usuarioId",s.pantalla_id AS "pantallaId",s.ultima_actividad AS "ultimaActividad",
          u.nombre,u.rol FROM kds.sesion s JOIN kds.usuario u ON u.id=s.usuario_id
        WHERE s.id=$1 AND s.pantalla_id=$2 AND s.fin IS NULL AND u.activo
          AND s.ultima_actividad > now()-interval '15 minutes'`,
      [id, pantalla],
    )
    return actual
  }

  return {
    sesion,
    async estado(pantalla: string | undefined, id?: string) {
      if (!pantalla) return { sesion: null, bloqueadaHasta: null }
      const [p] = await base.consultar<{ bloqueada_hasta: Date | null }>(
        'SELECT bloqueada_hasta FROM kds.pantalla WHERE id=$1 AND bloqueada_hasta>now()', [pantalla],
      )
      return { sesion: (await sesion(id, pantalla)) ?? null, bloqueadaHasta: p?.bloqueada_hasta ?? null }
    },
    async iniciar(pantalla: string, pin: string) {
      const candidato = await buscarPin(base, crypto, pin)
      return base.transaccion(datos => iniciarSesion(registroAcceso(datos, pantalla, candidato), new Date()))
    },
    async actividad(actual: Sesion) {
      const [fila] = await base.consultar<{ ultima_actividad: Date }>(
        `UPDATE kds.sesion SET ultima_actividad=now() WHERE id=$1 AND fin IS NULL
           AND ultima_actividad>now()-interval '15 minutes' RETURNING ultima_actividad`,
        [actual.id],
      )
      exigir(fila, 'SESION', 'La sesión terminó por inactividad.')
      return { ultimaActividad: fila.ultima_actividad }
    },
    cerrar(actual: Sesion) {
      return base.transaccion(async datos => {
        const [fila] = await datos.consultar('UPDATE kds.sesion SET fin=now() WHERE id=$1 AND fin IS NULL RETURNING id',
          [actual.id])
        if (fila) await auditar(datos, actual, 'CERRAR_SESION')
      })
    },
    expirar() {
      return base.transaccion(async datos => {
        const vencidas = await datos.consultar<Sesion>(
          `UPDATE kds.sesion SET fin=ultima_actividad+interval '15 minutes'
            WHERE fin IS NULL AND ultima_actividad <= $1
            RETURNING id, usuario_id AS "usuarioId",pantalla_id AS "pantallaId"`, [new Date(Date.now() - inactividadMs)],
        )
        for (const vencida of vencidas) await auditar(datos, vencida, 'CERRAR_SESION', 'INACTIVIDAD')
        return vencidas.map(vencida => vencida.id)
      })
    },
  }
}
