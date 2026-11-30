import { PGlite, types } from '@electric-sql/pglite'
import type { Conexion } from '../src/server/core.ts'
import { migrarEsquema } from './migraciones.ts'

export async function abrirPglite(dataDir?: string): Promise<Conexion> {
  const postgres = await PGlite.create({ dataDir, parsers: { [types.INT8]: v => v, [types.NUMERIC]: v => v } })
  const adaptar = (cliente: Pick<PGlite, 'query' | 'exec'>) => ({
    async consultar<T extends object>(sql: string, valores: unknown[] = []) {
      return (await cliente.query<T>(sql, valores)).rows
    },
    async ejecutar(sql: string) { await cliente.exec(sql) },
  })
  const migrar: Conexion['migrar'] = trabajo => postgres.transaction(tx => trabajo(adaptar(tx)))
  const conexion: Conexion = {
    base: { consultar: adaptar(postgres).consultar, transaccion: migrar },
    cerrar: () => postgres.close(),
    migrar,
  }
  try {
    await migrarEsquema(conexion)
    return conexion
  } catch (error) {
    await conexion.cerrar()
    throw error
  }
}

export function baseTemporal() {
  return abrirPglite()
}
