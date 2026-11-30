import EmbeddedPostgres from 'embedded-postgres'
import { access } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import type { Conexion } from '../src/server/core.ts'
import { postgres } from '../src/server/postgres.ts'
import { migrarEsquema } from './migraciones.ts'

export async function abrirPostgresLocal(opciones: {
  directorio: string; puerto: number; clave: string; temporal?: boolean
}): Promise<Conexion> {
  const directorio = resolve(opciones.directorio)
  const servidor = new EmbeddedPostgres({
    databaseDir: directorio, port: opciones.puerto, user: 'postgres', password: opciones.clave,
    authMethod: 'scram-sha-256', persistent: !opciones.temporal, postgresFlags: ['-h', '127.0.0.1'],
    onLog: () => {},
  })
  const existe = await access(join(directorio, 'PG_VERSION')).then(() => true, error => {
    if (error.code !== 'ENOENT') throw error
    return false
  })
  if (!existe) await servidor.initialise()
  await servidor.start()

  const url = 'postgresql://postgres:' + encodeURIComponent(opciones.clave) + '@127.0.0.1:' + opciones.puerto + '/postgres'
  const conexion = postgres(url)
  async function cerrar() {
    await conexion.cerrar()
    await servidor.stop()
  }
  try {
    await migrarEsquema(conexion)
  } catch (error) {
    await cerrar()
    throw error
  }
  return { ...conexion, cerrar }
}
