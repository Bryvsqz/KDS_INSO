# KDS para restaurantes

Sistema de pantallas de cocina (KDS) que conecta **salón → cocina → caja**. El personal registra comandas por mesa, cocina organiza la preparación por estación y caja cierra la cuenta. Administración gestiona la carta, las mesas y las estaciones, y consulta reportes de ventas y tiempos de preparación.

## Qué hace

- **Salón:** registra comandas, cambia ítems pendientes y consulta el estado del pedido.
- **Cocina:** recibe los ítems en la cola de su estación y marca cuáles están listos.
- **Caja:** registra cobros de salón, para llevar y delivery. El flujo de demostración usa un POS simulado; no procesa pagos reales.
- **Administración:** configura el servicio y consulta indicadores de ventas, pedidos y preparación.

## Cómo está construido

| Componente | Responsabilidad |
| --- | --- |
| [Interfaz web](src/web) | React y TypeScript. Cada rol ve su propia pantalla. En local, un aviso por WebSocket hace que la pantalla consulte el estado actualizado. |
| [API HTTP](src/server/http.ts) | Node.js y Express. Valida entradas, comprueba la sesión y aplica permisos por rol. |
| [Aplicación](src/server/aplicacion) y [dominio](src/server/dominio) | Separan los casos de uso de las reglas sobre comandas, estados e importes. |
| [Persistencia](src/server/postgres.ts) y [esquema](Base_de_Datos/KDS.sql) | PostgreSQL guarda cada operación en una transacción; el esquema y las migraciones mantienen las reglas de consistencia. |

Al [registrar una comanda](src/server/aplicacion/comandas.ts), la API comprueba la mesa y la carta. PostgreSQL guarda los ítems y actualiza el estado en una sola transacción. Solo después de confirmar se notifica el cambio a cocina. Las referencias de las operaciones permiten reintentar sin duplicar comandas ni comprobantes. La variante de Vercel consulta cambios periódicamente en vez de utilizar WebSocket.

## Demo local

Requiere Node.js 24 o posterior. Desde la raíz del repositorio:

```sh
npm ci
npm run presentacion
```

Abre [localhost:4173](http://localhost:4173). La demo inicia PostgreSQL en un perfil separado del modo operativo, incluye mesas, carta y estaciones ficticias, y muestra en la terminal los PIN de prueba de cada rol. Para arrancar con una base operativa local en lugar de los datos de demo, usa `npm run local`.

## Pruebas

```sh
npm run build
npm test
npm run test:postgres
```

La [suite](tests) cubre las reglas de pedidos y cobros, permisos por rol, reintentos y recuperación tras reinicio. Las pruebas de integración incluyen PostgreSQL nativo y un escenario de sincronización de 20 terminales con 50 pedidos activos.
