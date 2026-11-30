import type { Base, Datos, Rol, Sesion } from './core.ts'
import { auditar, exigir } from './core.ts'
import type { Seguridad } from './acceso.ts'

type Tipo = 'usuarios' | 'categorias' | 'platos' | 'mesas' | 'estaciones'
type Id = { id: string }
const consultas: Record<Tipo, string> = {
  usuarios: 'SELECT id,nombre,rol,activo FROM kds.usuario ORDER BY id',
  categorias: `SELECT c.*,(SELECT count(*)::int FROM kds.plato p WHERE p.categoria_id=c.id AND p.activo) AS platos
    FROM kds.categoria c ORDER BY id`,
  platos: `SELECT p.*,c.nombre AS categoria,e.nombre AS estacion FROM kds.plato p
    JOIN kds.categoria c ON c.id=p.categoria_id LEFT JOIN kds.estacion_cocina e ON e.id=p.estacion_cocina_id ORDER BY p.id`,
  mesas: 'SELECT id,numero,capacidad,estado,activa FROM kds.mesa ORDER BY numero',
  estaciones: `SELECT e.*,
    (SELECT count(*)::int FROM kds.item_pedido i WHERE i.estacion_cocina_id=e.id AND i.estado='PENDIENTE') AS pendientes,
    (SELECT count(*)::int FROM kds.plato p WHERE p.estacion_cocina_id=e.id) AS platos
    FROM kds.estacion_cocina e ORDER BY id`,
}

async function registrar(datos: Datos, sesion: Sesion, id: string, accion: string) {
  await auditar(datos, sesion, accion, 'ID ' + id)
  return { id }
}

export function configuracion(base: Base, crypto: Seguridad, estacionReservada: (id: string, datos: Datos) => Promise<boolean>) {
  return {
    listar: (tipo: Tipo) => base.consultar(consultas[tipo]),
    usuario(sesion: Sesion, id: string | null, cambio: { nombre: string; rol: Rol; activo: boolean; pin?: string }) {
      return base.transaccion(async datos => {
        const pin = cambio.pin ? await crypto.crearPin(cambio.pin) : undefined
        if (pin) {
          const [duplicado] = await datos.consultar(
            "SELECT id FROM kds.usuario WHERE split_part(hash_pin,':',1)=$1 AND id IS DISTINCT FROM $2",
            [crypto.huella(cambio.pin!), id],
          )
          exigir(!duplicado, 'CONFLICTO', 'El PIN ya está asignado.')
        }

        if (!id) {
          exigir(pin, 'ENTRADA', 'Ingresa un PIN de seis dígitos para el usuario.')
          const [nuevo] = await datos.consultar<Id>(
            'INSERT INTO kds.usuario(nombre,rol,activo,hash_pin,salt_pin) VALUES ($1,$2,$3,$4,$5) RETURNING id',
            [cambio.nombre, cambio.rol, cambio.activo, pin.hash, pin.salt],
          )
          return { ...await registrar(datos, sesion, nuevo.id, 'REGISTRAR_USUARIO'), sesionesCerradas: [] as string[] }
        }

        const [anterior] = await datos.consultar<{ rol: Rol; activo: boolean }>(
          'SELECT rol,activo FROM kds.usuario WHERE id=$1', [id],
        )
        exigir(anterior, 'AUSENTE', 'No se encontró el usuario.')
        if (anterior.rol === 'ADMINISTRADOR' && anterior.activo && (!cambio.activo || cambio.rol !== 'ADMINISTRADOR')) {
          const [otro] = await datos.consultar("SELECT id FROM kds.usuario WHERE activo AND rol='ADMINISTRADOR' AND id<>$1", [id])
          exigir(otro, 'CONFLICTO', 'Debe quedar al menos un administrador activo.')
        }
        await datos.consultar(
          `UPDATE kds.usuario SET nombre=$2,rol=$3,activo=$4,
             hash_pin=coalesce($5,hash_pin),salt_pin=coalesce($6,salt_pin) WHERE id=$1`,
          [id, cambio.nombre, cambio.rol, cambio.activo, pin?.hash ?? null, pin?.salt ?? null],
        )
        let sesionesCerradas: string[] = []
        if (!cambio.activo || pin || anterior.rol !== cambio.rol) {
          const cerradas = await datos.consultar<Sesion>(
            `UPDATE kds.sesion SET fin=now() WHERE usuario_id=$1 AND fin IS NULL
              RETURNING id, usuario_id AS "usuarioId",pantalla_id AS "pantallaId"`, [id],
          )
          for (const anterior of cerradas) await auditar(datos, anterior, 'CERRAR_SESION', 'CAMBIO_DE_ACCESO')
          sesionesCerradas = cerradas.map(s => s.id)
        }
        return { ...await registrar(datos, sesion, id, 'ACTUALIZAR_USUARIO'), sesionesCerradas }
      })
    },
    mesa(sesion: Sesion, id: string | null, cambio: { numero: number; capacidad: number; activa: boolean }) {
      return base.transaccion(async datos => {
        const [fila] = await datos.consultar<Id>(
          id ? `UPDATE kds.mesa SET numero=$1,capacidad=$2,activa=$3
                  WHERE id=$4 AND ($3 OR estado='LIBRE') RETURNING id`
             : 'INSERT INTO kds.mesa(numero,capacidad,activa) VALUES ($1,$2,$3) RETURNING id',
          [cambio.numero, cambio.capacidad, cambio.activa, ...(id ? [id] : [])],
        )
        exigir(fila, 'CONFLICTO', 'Solo puedes desactivar una mesa libre.')
        return registrar(datos, sesion, fila.id, id ? 'ACTUALIZAR_MESA' : 'REGISTRAR_MESA')
      })
    },
    categoria(sesion: Sesion, id: string | null, cambio: { nombre: string; activa: boolean }) {
      return base.transaccion(async datos => {
        if (id && !cambio.activa) {
          const [plato] = await datos.consultar('SELECT id FROM kds.plato WHERE categoria_id=$1 AND activo LIMIT 1', [id])
          exigir(!plato, 'CONFLICTO', 'La categoría todavía tiene platos activos.')
        }
        const [duplicado] = await datos.consultar(
          'SELECT id FROM kds.categoria WHERE lower(nombre)=lower($1) AND id IS DISTINCT FROM $2', [cambio.nombre,id],
        )
        exigir(!duplicado, 'CONFLICTO', 'Ya existe una categoría con ese nombre.')
        const [fila] = await datos.consultar<Id>(
          id ? 'UPDATE kds.categoria SET nombre=$1,activa=$2 WHERE id=$3 RETURNING id'
             : 'INSERT INTO kds.categoria(nombre,activa) VALUES ($1,$2) RETURNING id',
          [cambio.nombre, cambio.activa, ...(id ? [id] : [])],
        )
        exigir(fila, 'AUSENTE', 'No se encontró la categoría.')
        return registrar(datos, sesion, fila.id, id ? 'ACTUALIZAR_CATEGORIA' : 'REGISTRAR_CATEGORIA')
      })
    },
    plato(sesion: Sesion, id: string | null, cambio: {
      nombre: string; activo: boolean; precio: string; categoriaId: string; estacionId: string | null
    }) {
      return base.transaccion(async datos => {
        const [categoria] = await datos.consultar<{ activa: boolean }>(
          'SELECT activa FROM kds.categoria WHERE id=$1', [cambio.categoriaId],
        )
        exigir(categoria && (!cambio.activo || categoria.activa), 'CONFLICTO', 'Selecciona una categoría activa.')
        if (cambio.estacionId) {
          const [estacion] = await datos.consultar('SELECT id FROM kds.estacion_cocina WHERE activa AND id=$1', [cambio.estacionId])
          exigir(estacion, 'CONFLICTO', 'Selecciona una estación activa.')
        }
        const [fila] = await datos.consultar<Id>(
          id ? `UPDATE kds.plato SET nombre=$1,activo=$2,precio_vigente=$3,categoria_id=$4,estacion_cocina_id=$5
                 WHERE id=$6 RETURNING id`
             : `INSERT INTO kds.plato(nombre,activo,precio_vigente,categoria_id,estacion_cocina_id,disponible)
                 VALUES ($1,$2,$3,$4,$5,true) RETURNING id`,
          [cambio.nombre, cambio.activo, cambio.precio, cambio.categoriaId, cambio.estacionId, ...(id ? [id] : [])],
        )
        exigir(fila, 'AUSENTE', 'No se encontró el plato.')
        return registrar(datos, sesion, fila.id, id ? 'ACTUALIZAR_PLATO' : 'REGISTRAR_PLATO')
      })
    },
    disponibilidad(sesion: Sesion, id: string, disponible: boolean) {
      return base.transaccion(async datos => {
        const [plato] = await datos.consultar<Id>(
          'UPDATE kds.plato SET disponible=$2 WHERE id=$1 AND activo RETURNING id', [id, disponible],
        )
        exigir(plato, 'CONFLICTO', 'El plato ya no está activo.')
        return registrar(datos, sesion, id, 'ACTUALIZAR_DISPONIBILIDAD')
      })
    },
    estacion(sesion: Sesion, id: string | null, cambio: { nombre: string; activa: boolean }) {
      return base.transaccion(async datos => {
        if (id && !cambio.activa) {
          exigir(!await estacionReservada(id, datos), 'CONFLICTO', 'Hay un cobro para llevar en curso que usa la estación.')
          const [uso] = await datos.consultar(
            `SELECT 1 FROM kds.plato WHERE estacion_cocina_id=$1
             UNION ALL SELECT 1 FROM kds.item_pedido WHERE estacion_cocina_id=$1 AND estado='PENDIENTE' LIMIT 1`, [id],
          )
          exigir(!uso, 'CONFLICTO', 'La estación tiene platos asignados o ítems pendientes.')
        }
        const [duplicado] = await datos.consultar(
          'SELECT id FROM kds.estacion_cocina WHERE lower(nombre)=lower($1) AND id IS DISTINCT FROM $2', [cambio.nombre,id],
        )
        exigir(!duplicado, 'CONFLICTO', 'Ya existe una estación con ese nombre.')
        const [fila] = await datos.consultar<Id>(
          id ? 'UPDATE kds.estacion_cocina SET nombre=$1,activa=$2 WHERE id=$3 RETURNING id'
             : 'INSERT INTO kds.estacion_cocina(nombre,activa) VALUES ($1,$2) RETURNING id',
          [cambio.nombre, cambio.activa, ...(id ? [id] : [])],
        )
        exigir(fila, 'AUSENTE', 'No se encontró la estación.')
        return registrar(datos, sesion, fila.id, id ? 'ACTUALIZAR_ESTACION' : 'REGISTRAR_ESTACION')
      })
    },
  }
}
