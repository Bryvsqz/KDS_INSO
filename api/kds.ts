import type { IncomingMessage, ServerResponse } from 'node:http'
import { ensamblarKds } from '../src/server/ensamblar.ts'
import { apiKds } from '../src/server/http.ts'
import { postgres } from '../src/server/postgres.ts'

function configurar() {
  const url = process.env.DATABASE_URL
  const secreto = process.env.KDS_SECRET
  const dominio = process.env.VERCEL_PROJECT_PRODUCTION_URL ?? process.env.VERCEL_URL
  const origen = process.env.PUBLIC_ORIGIN || (dominio && 'https://' + dominio)
  if (!url || !secreto || !origen) throw new Error('Faltan variables de servidor para iniciar KDS.')

  const origenes = [process.env.VERCEL_URL, process.env.VERCEL_BRANCH_URL]
    .filter(Boolean).map(host => 'https://' + host)
  const certificado = process.env.DATABASE_CA?.replaceAll('\\n', '\n')
  const conexion = postgres(url, { max: 2, certificado })
  return apiKds(ensamblarKds(conexion.base, secreto), { origen, origenes })
}

let aplicacion: ReturnType<typeof configurar> | undefined

export default function handler(req: IncomingMessage, res: ServerResponse) {
  const url = new URL(req.url ?? '/', 'http://localhost')
  if (url.pathname === '/api/kds') {
    const ruta = url.searchParams.get('__kds_ruta')
    if (!ruta || !/^[a-z0-9/-]{1,180}$/i.test(ruta)) {
      res.writeHead(404, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
      return res.end(JSON.stringify({ mensaje: 'Operación desconocida.' }))
    }
    url.pathname = '/api/' + ruta
    url.searchParams.delete('__kds_ruta')
    req.url = url.pathname + url.search
  }
  try {
    aplicacion ??= configurar()
  } catch {
    res.writeHead(503, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
    return res.end(JSON.stringify({ mensaje: 'El KDS aún no tiene configurada su conexión.' }))
  }
  return aplicacion(req, res)
}
