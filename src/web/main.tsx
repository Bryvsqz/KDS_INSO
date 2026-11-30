import { useCallback, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Gestion, Reportes } from './admin.tsx'
import { api, Contexto, ErrorApi } from './api.tsx'
import type { Rol, Sesion } from './api.tsx'
import { Cierre, Cola, Cuentas, Disponibilidad, Vigentes } from './cocina-caja.tsx'
import { CuentaMesa, Mesas, NuevoPedido, Preparacion } from './operacion.tsx'
import { Boton, Estado, Logo, Mensaje, textoEstado } from './ui.tsx'
import './estilos.css'

type EstadoSesion = { sesion: Sesion | null; bloqueadaHasta: string | null; presentacion: boolean; consultaPeriodica: boolean }
const navegacion: Record<Rol, [string, string][]> = {
  MESERO: [['/mesas', 'Mesas'], ['/vigentes', 'Pedidos de caja']],
  COCINERO: [['/cola', 'Cola de estación'], ['/disponibilidad', 'Disponibilidad']],
  CAJERO: [['/nuevo', 'Nuevo pedido'], ['/cuentas', 'Cuentas de salón'], ['/vigentes', 'Pedidos vigentes'], ['/cierre', 'Cierre de caja']],
  ADMINISTRADOR: [['/admin/usuarios', 'Usuarios'], ['/admin/platos', 'Carta'], ['/admin/mesas', 'Mesas'], ['/admin/estaciones', 'Estaciones'], ['/reportes', 'Reportes']],
}
const rolesPresentacion: [Rol, string, string][] = [
  ['MESERO', 'Salón', '111111'], ['COCINERO', 'Cocina', '222222'], ['CAJERO', 'Caja', '333333'],
  ['ADMINISTRADOR', 'Administración', '444444'],
]

function Acceso({ estado, mensaje, ingresar, guia }: {
  estado: EstadoSesion; mensaje: string; ingresar: (s: Sesion) => void; guia: () => void
}) {
  const [pin, setPin] = useState('')
  const [error, setError] = useState('')
  const [pendiente, setPendiente] = useState(false)
  const [limite, setLimite] = useState(estado.bloqueadaHasta)
  const [ahora, setAhora] = useState(Date.now())
  const restante = Math.max(0, Math.ceil((Date.parse(limite ?? '') - ahora) / 1000)) || 0
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (!limite) return
    const timer = setInterval(() => setAhora(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [limite])
  async function enviar() {
    if (pendiente || restante) return
    if (pin.length !== 6) {
      setError('Ingresa los seis dígitos del PIN.')
      input.current?.focus()
      return
    }
    setError('')
    setPendiente(true)
    try {
      ingresar(await api<Sesion>('/sesion', 'POST', { pin }))
    } catch (e) {
      setPin('')
      if (e instanceof ErrorApi && e.datos.bloqueadaHasta) {
        setLimite(e.datos.bloqueadaHasta)
        setAhora(Date.now())
      } else setError(e instanceof Error ? e.message : 'No se pudo iniciar sesión.')
    } finally {
      setPendiente(false)
    }
  }
  return <div className="acceso">
    <aside className="identidad">
      <div className="identidad-marca"><Logo /><div><div className="micro">KDS / Operación</div><strong>Estación de trabajo</strong></div></div>
      <div className="identidad-texto"><h1>Servicio<br />coordinado</h1><p>Salón, cocina y caja comparten el avance de cada pedido.</p></div>
      <ul>{['Salón', 'Cocina', 'Caja'].map((area, i) => <li key={area}><span>0{i + 1}</span>{area}</li>)}</ul>
      <small>Uso interno / Personal autorizado</small>
    </aside>
    <main className="acceso-main">
      <form className="pin-form" onSubmit={e => { e.preventDefault(); void enviar() }}>
        <div className="micro">Identificación del personal</div>
        <h1>Iniciar sesión</h1>
        {restante ? <Mensaje tono="aviso" texto={'Pantalla bloqueada. Intenta de nuevo en ' +
          Math.floor(restante / 60) + ':' + String(restante % 60).padStart(2, '0') + '.'} /> : <>
          <p>Ingresa tu PIN de seis dígitos.</p>
          <div className="pin-display" onClick={() => input.current?.focus()}>
            <input ref={input} aria-label="PIN de seis dígitos" type="password" inputMode="numeric" autoComplete="off"
              maxLength={6} value={pin} onChange={e => setPin(e.target.value.replace(/\D/g, '').slice(0, 6))} />
            {Array.from({ length: 6 }, (_, i) => <i aria-hidden="true" key={i} className={i < pin.length ? 'lleno' : ''} />)}
          </div>
          <div className="teclado">{'123456789'.split('').map(n => <Boton key={n} disabled={pendiente}
            onClick={() => setPin(v => (v + n).slice(0, 6))}>{n}</Boton>)}
            <Boton tono="subtle" disabled={pendiente} onClick={() => setPin(v => v.slice(0, -1))}>Borrar</Boton>
            <Boton disabled={pendiente} onClick={() => setPin(v => (v + '0').slice(0, 6))}>0</Boton>
            <Boton type="submit" tono="primary" disabled={pendiente}>Ingresar</Boton>
          </div>
          <Mensaje texto={error} tono="error" /><Mensaje texto={mensaje} tono="aviso" />
        </>}
      </form>
      {estado.presentacion && <Boton className="guia-enlace" onClick={guia}>← Guía de presentación</Boton>}
    </main>
  </div>
}

function Guia({ volver }: { volver: () => void }) {
  return <main className="guia">
    <header><div className="identidad-marca"><Logo /><strong>KDS / 3.4 Interfaces</strong></div>
      <h1>Operación de restaurante</h1><p>Recorrido de presentación, del pedido al servicio y el cobro.</p></header>
    <section><h2>Elige un recorrido</h2><p>Abre el acceso e ingresa el PIN de la cuenta de presentación.</p>
      <div className="guia-opciones">{rolesPresentacion.map(([rol, area, pin]) => <article className="panel contenido" key={rol}>
        <div className="micro">{textoEstado(rol)}</div><h2>{area}</h2><Estado valor={'PIN ' + pin} color="mint" />
        <Boton className="ancho" tono="primary" onClick={volver}>Abrir acceso →</Boton></article>)}</div></section>
  </main>
}

function Vista({ rol, ruta, ir }: { rol: Rol; ruta: string; ir: (ruta: string, forzar?: boolean) => void }) {
  if (ruta === '/vigentes' && (rol === 'MESERO' || rol === 'CAJERO')) return <Vigentes mesero={rol === 'MESERO'} />
  const cuenta = ruta.match(/^\/cuentas\/(\d+)$/)
  if (cuenta && (rol === 'MESERO' || rol === 'CAJERO')) return <CuentaMesa key={ruta} caja={rol === 'CAJERO'} id={cuenta[1]} ir={ir} />
  if (rol === 'MESERO') {
    const mesa = ruta.match(/^\/mesas\/(\d+)(\/nueva)?$/)
    if (mesa) return mesa[2] ? <NuevoPedido key={ruta} mesaId={mesa[1]} ir={ir} /> : <Preparacion key={ruta} id={mesa[1]} ir={ir} />
    return <Mesas ir={ir} />
  }
  if (rol === 'COCINERO') return ruta === '/disponibilidad' ? <Disponibilidad /> : <Cola />
  if (rol === 'CAJERO') {
    if (ruta === '/cuentas') return <Cuentas ir={ir} />
    if (ruta === '/cierre') return <Cierre />
    return <NuevoPedido ir={ir} />
  }
  if (ruta === '/reportes') return <Reportes />
  const adm = ruta.split('/').at(-1)
  if (adm === 'platos' || adm === 'categorias' || adm === 'mesas' || adm === 'estaciones')
    return <Gestion key={adm} tipo={adm} ir={ir} />
  return <Gestion key="usuarios" tipo="usuarios" ir={ir} />
}

function App() {
  const [estado, setEstado] = useState<EstadoSesion>()
  const [sesion, setSesion] = useState<Sesion>()
  const [errorInicio, setErrorInicio] = useState('')
  const [aviso, enviarAviso] = useState('')
  const [guia, setGuia] = useState(false)
  const [ruta, setRuta] = useState('')
  const [revision, setRevision] = useState(0)
  const [enLinea, setEnLinea] = useState(false)
  const pendiente = useRef(false)
  const cobroAbierto = useRef(false)
  const ultimaActividad = useRef(0)
  const salidaManual = useRef(false)
  const refrescar = useCallback(() => setRevision(r => r + 1), [])
  const borrador = useCallback((v: boolean) => { pendiente.current = v }, [])
  const abandonar = useCallback((v: boolean) => { cobroAbierto.current = v }, [])
  const terminar = useCallback(() => {
    setSesion(undefined)
    setEnLinea(false)
    if (!salidaManual.current) enviarAviso('La sesión terminó. Ingresa tu PIN para volver a operar.')
  }, [])
  const ingresar = useCallback((s: Sesion) => {
    salidaManual.current = false
    setSesion(s)
    setRuta(navegacion[s.rol][0][0])
    enviarAviso('')
    ultimaActividad.current = Date.parse(s.ultimaActividad)
  }, [])
  const cargar = useCallback(() => {
    setErrorInicio('')
    api<EstadoSesion>('/sesion').then(e => {
      setEstado(e)
      if (e.sesion) ingresar(e.sesion)
    }).catch(() => setErrorInicio('No se pudo conectar con el servidor.'))
  }, [ingresar])
  useEffect(cargar, [cargar])

  const activa = Boolean(sesion)
  const consultaPeriodica = estado?.consultaPeriodica === true
  useEffect(() => {
    if (!activa || consultaPeriodica) return
    let ws: WebSocket | undefined
    let reintento: ReturnType<typeof setTimeout>
    let cerrando = false
    let ultimoMensaje = 0
    function conectar() {
      ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/eventos')
      ultimoMensaje = Date.now()
      ws.onmessage = e => {
        ultimoMensaje = Date.now()
        setEnLinea(true)
        if (e.data !== 'pulso') refrescar()
      }
      ws.onclose = e => {
        if (cerrando) return
        setEnLinea(false)
        if (e.code === 4001) terminar()
        else {
          refrescar()
          reintento = setTimeout(conectar, 1000)
        }
      }
    }
    conectar()
    const monitor = setInterval(() => {
      if (ws?.readyState === WebSocket.OPEN && Date.now() - ultimoMensaje > 4000) {
        setEnLinea(false)
        refrescar()
        ws.close()
      }
    }, 500)
    return () => {
      cerrando = true
      clearTimeout(reintento)
      clearInterval(monitor)
      ws?.close()
    }
  }, [activa, consultaPeriodica, refrescar, terminar])

  useEffect(() => {
    if (!activa) return
    const timer = setInterval(() => {
      if (Date.now() - ultimaActividad.current >= 900_000) terminar()
      else if (consultaPeriodica || !enLinea) refrescar()
    }, 2000)
    return () => clearInterval(timer)
  }, [activa, consultaPeriodica, enLinea, refrescar, terminar])

  useEffect(() => {
    if (!activa) return
    let enviando = false
    function actividad() {
      if (enviando || Date.now() - ultimaActividad.current < 12_000) return
      enviando = true
      void api<{ ultimaActividad: string }>('/actividad', 'POST')
        .then(r => { ultimaActividad.current = Date.parse(r.ultimaActividad) })
        .catch(e => { if (e instanceof ErrorApi && e.estado === 401) terminar() })
        .finally(() => { enviando = false })
    }
    document.addEventListener('pointerdown', actividad)
    document.addEventListener('keydown', actividad)
    return () => {
      document.removeEventListener('pointerdown', actividad)
      document.removeEventListener('keydown', actividad)
    }
  }, [activa, terminar])

  function confirmarSalida() {
    if (cobroAbierto.current) {
      enviarAviso('Finaliza o abandona el cobro en curso antes de salir.')
      return false
    }
    return !pendiente.current || window.confirm('¿Salir y descartar el registro en curso?')
  }

  function ir(nueva: string, forzar = false) {
    if (nueva === ruta || (!forzar && !confirmarSalida())) return
    setRuta(nueva)
    if (!forzar) enviarAviso('')
  }

  async function salir() {
    if (!confirmarSalida()) return
    salidaManual.current = true
    try {
      await api('/sesion', 'DELETE')
      setSesion(undefined)
      setEnLinea(false)
      enviarAviso('')
    } catch (error) {
      salidaManual.current = false
      enviarAviso(error instanceof Error ? error.message : 'No se pudo cerrar sesión.')
    }
  }

  if (errorInicio) return <main className="conectar"><Mensaje texto={errorInicio} tono="error" /><Boton onClick={cargar}>Volver a conectar</Boton></main>
  if (!estado) return <main className="conectar"><p role="status">Conectando con KDS…</p></main>
  if (!sesion) return guia ? <Guia volver={() => setGuia(false)} /> : <Acceso estado={estado} ingresar={ingresar} mensaje={aviso} guia={() => setGuia(true)} />
  return <Contexto.Provider value={{ usuarioId: sesion.usuarioId, revision, refrescar, enviarAviso, borrador, abandonar, terminar }}>
    <header className="barra-principal">
      <div className="marca"><Logo /><div><strong>KDS</strong><small>{textoEstado(sesion.rol)}</small></div></div>
      <nav aria-label="Módulos">{navegacion[sesion.rol].map(([link, etiqueta]) => {
        const activo = ruta === link || ruta.startsWith(link + '/') ||
          (link === '/admin/platos' && ruta === '/admin/categorias')
        return <Boton key={link} tono={activo ? 'subtle' : 'plain'} aria-current={activo ? 'page' : undefined} onClick={() => ir(link)}>{etiqueta}</Boton>
      })}</nav>
      <div className="acciones estado-sesion"><Estado valor={consultaPeriodica ? 'Actualización automática' : enLinea ? 'En línea' : 'Reconectando'}
        color={consultaPeriodica || enLinea ? 'green' : 'amber'} />
        <Boton onClick={salir}>Cerrar sesión</Boton></div>
    </header>
    <main className="pagina">
      <Mensaje texto={aviso} />
      <Vista rol={sesion.rol} ruta={ruta} ir={ir} />
      <footer>KDS / Operación de restaurante</footer>
    </main>
  </Contexto.Provider>
}

const raiz = document.getElementById('root')
if (raiz) createRoot(raiz).render(<App />)
