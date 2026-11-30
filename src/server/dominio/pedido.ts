import { requerir } from './reglas.ts'

export type Linea = { platoId: string; cantidad: number; estacionId?: string; precio?: string }
export type LineaValidada = { platoId: string; cantidad: number; estacionId: string; precio: string }
export type PlatoDisponible = { id: string; nombre: string; habilitado: boolean; estacionId: string | null; precio: string }
export type EstadoComanda = 'CANCELADO' | 'EN_COLA' | 'PARCIALMENTE_LISTO' | 'LISTO' | 'SERVIDO'

export function validarLineas(lineas: readonly Linea[]) {
  requerir(lineas.length, 'ENTRADA', 'Agrega al menos un plato a la comanda.')
  requerir(lineas.every(linea => Number.isInteger(linea.cantidad) && linea.cantidad > 0),
    'ENTRADA', 'La cantidad de cada plato debe ser un entero mayor que cero.')
  requerir(new Set(lineas.map(linea => linea.platoId)).size === lineas.length,
    'ENTRADA', 'Agrupa las cantidades de cada plato.')
}

export function confirmarCarta(lineas: readonly Linea[], platos: readonly PlatoDisponible[]): LineaValidada[] {
  const porId = new Map(platos.map(plato => [plato.id, plato]))
  const bloqueados = lineas.map(linea => linea.platoId).filter(id => !porId.get(id)?.habilitado)
    .map(id => porId.get(id)?.nombre ?? 'Plato ' + id)
  requerir(!bloqueados.length, 'CONFLICTO', 'Revisa estos platos de la comanda: ' + bloqueados.join(', ') + '.')
  return lineas.map(linea => {
    const plato = porId.get(linea.platoId)
    requerir(plato?.estacionId, 'CONFLICTO', 'El plato dejó de tener una estación activa.')
    requerir((linea.estacionId === undefined || linea.estacionId === plato.estacionId) &&
      (linea.precio === undefined || linea.precio === plato.precio),
    'CONFLICTO', 'Cambió el precio o la estación de ' + plato.nombre + '. Revisa la carta antes de confirmar.')
    return { platoId: linea.platoId, cantidad: linea.cantidad, estacionId: plato.estacionId, precio: plato.precio }
  })
}

export function estadoDePreparacion(activos: number, listos: number): EstadoComanda {
  if (!activos) return 'CANCELADO'
  if (listos === activos) return 'LISTO'
  return listos ? 'PARCIALMENTE_LISTO' : 'EN_COLA'
}
