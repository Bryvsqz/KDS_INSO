import pg from 'pg'
import { setTimeout as esperar } from 'node:timers/promises'
import type { PoolClient } from 'pg'
import type { Conexion, Datos } from './core.ts'
import { ErrorRegla } from './dominio/reglas.ts'

export function postgres(url: string, opciones?: { max?: number; certificado?: string }): Conexion {
  const ssl = opciones?.certificado ? { ca: opciones.certificado, rejectUnauthorized: true } : undefined
  const pool = new pg.Pool({ connectionString: url, ssl, max: opciones?.max ?? 10, connectionTimeoutMillis: 8000 })
  pool.on('error', error => console.error('PostgreSQL:', error.message))

  const adaptar = (cliente: pg.Pool | PoolClient): Datos => ({
    async consultar<T extends object>(sql: string, valores: unknown[] = []) {
      return (await cliente.query<T>(sql, valores)).rows
    },
  })

  const migrar: Conexion['migrar'] = async trabajo => {
      const cliente = await pool.connect()
      let descartar = false
      try {
        const limite = Date.now() + 8000
        // Cada intento abre una transacción nueva, de modo que now() se mantiene
        // estable dentro de ella y respeta el orden de escrituras del restaurante.
        for (;;) {
          await cliente.query('BEGIN')
          const acceso = await cliente.query<{ bloqueado: boolean }>('SELECT pg_try_advisory_xact_lock(267931) AS bloqueado')
          if (acceso.rows[0].bloqueado) break
          await cliente.query('ROLLBACK')
          if (Date.now() >= limite) throw new ErrorRegla('OCUPADO', 'El sistema está ocupado. Reintenta en unos segundos.')
          await esperar(15 + Math.floor(Math.random() * 25))
        }
        const resultado = await trabajo({
          ...adaptar(cliente),
          async ejecutar(sql) { await cliente.query(sql) },
        })
        await cliente.query('COMMIT')
        return resultado
      } catch (error) {
        try {
          await cliente.query('ROLLBACK')
        } catch {
          descartar = true
        }
        throw error
      } finally {
        // Una conexión que perdió el socket se descarta en lugar de reusarse.
        cliente.release(descartar)
      }
  }
  return {
    base: { consultar: adaptar(pool).consultar, transaccion: migrar },
    cerrar: () => pool.end(),
    migrar,
  }
}
