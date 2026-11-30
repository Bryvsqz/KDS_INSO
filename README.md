# KDS del restaurante

Sistema de pedidos de salón, cocina y caja, con administración y reportes. Usa las interfaces de «KDS · 3.4 Interfaces» y el esquema PostgreSQL del proyecto.

## Arranque en la laptop

Instala Node.js 24 o posterior y ejecuta estos comandos desde la carpeta del proyecto.

```powershell
npm ci
npm run local
```

Abre [KDS en localhost](http://localhost:4173). El comando inicia PostgreSQL 17 nativo, aplica las migraciones y conserva los datos al cerrar. En el primer arranque muestra el PIN generado para Administración, salvo que hayas definido `KDS_ADMIN_PIN` en `.env`. Usa ese perfil para dar de alta usuarios, mesas, categorías, platos y estaciones. En Windows los datos y la clave del servidor quedan en `%LOCALAPPDATA%\KDS-restaurante\operacion`.

Para la exposición, ejecuta `npm run presentacion` en su lugar. Abre el mismo KDS con una base aparte que trae 12 mesas, carta, estaciones y cuatro cuentas ficticias. Usa `npm run presentacion -- --nueva` para abrir una instalación adicional con las mesas libres. Los perfiles de Chromium permiten tener varios roles abiertos al mismo tiempo.

| Rol de presentación | PIN ficticio |
| --- | --- |
| Mesero | `111111` |
| Cocinero | `222222` |
| Cajero | `333333` |
| Administrador | `444444` |

Recorrido de exposición. En salón registra en la Mesa 08 un plato de Parrilla y uno de Guarniciones. En cocina marca ambos ítems como listos en sus estaciones. Vuelve a salón para marcar el pedido servido y generar la cuenta. Confirma el POS simulado como mesero o registra el efectivo como cajero. Abre Reportes con el administrador para ver el pago.

## Arquitectura

| Componente | Responsabilidad |
| --- | --- |
| [React](src/web/main.tsx) | Muestra las pantallas del rol, conserva el borrador en edición y vuelve a consultar al recibir cambios por WebSocket. |
| [Adaptador HTTP](src/server/http.ts) | Valida solicitudes, comprueba la sesión, aplica permisos, traduce errores y publica cambios confirmados. |
| [Aplicación](src/server/aplicacion/) | Coordina registro de comandas, preparación, pago de cuentas e inicio de sesión mediante contratos tipados. |
| [Dominio](src/server/dominio/) | Valida líneas, estados, permisos e importes con TypeScript y pruebas independientes. |
| [Persistencia](src/server/postgres.ts) | Ejecuta consultas y transacciones. Los triggers y restricciones del [esquema](Base_de_Datos/KDS.sql) comprueban el estado al confirmar. |
| [Ensamblaje](src/server/ensamblar.ts) | Conecta acceso, pedidos, caja, configuración, reportes y PostgreSQL para cada instalación. |

Ejemplo para explicar el diseño. React envía una comanda con una referencia. La API valida la solicitud y autoriza al mesero. [Registrar comanda](src/server/aplicacion/comandas.ts) revisa la mesa y los platos, guarda los ítems y actualiza el estado mediante un contrato. El adaptador PostgreSQL ejecuta estos pasos en una sola transacción. Después de confirmar, la API avisa a las pantallas de cocina.

Caja registra las confirmaciones del POS externo y de la plataforma de delivery. Un cobro para llevar sin confirmación se conserva como captura temporal. Una vez confirmado, el KDS conserva una referencia recuperable para terminar el registro y devolver el mismo comprobante en reintentos.

## Verificación

```powershell
npm run build
npm test
npm run test:postgres
```

| Casos | Verificación automatizada |
| --- | --- |
| CUS-01 y CUS-02 | Mesas activas, alta de comanda por estación, carta que cambia y reintentos sin duplicados. |
| CUS-03 a CUS-06 | Modificar y cancelar ítems pendientes, consultar el detalle de la atención y marcar servido. |
| CUS-07 y CUS-08 | Consolidación de cuenta, confirmación de POS por el rol previsto y recuperación del comprobante. |
| CUS-09 a CUS-12 | Prioridad de colas, confirmaciones simultáneas, empaque, avance cruzado y disponibilidad de platos. |
| CUS-13 a CUS-16 | Para llevar, delivery, efectivo de salón y caja, comprobante único, recuperación tras reinicio y consulta de pedidos vigentes. |
| CUS-17 | Resumen por método, cierre y rechazo de una segunda confirmación sobre el mismo conjunto de pagos. |
| CUS-18 a CUS-22 | Operaciones administrativas y restricciones al desactivar usuarios, categorías o estaciones. |
| CUS-23 | Ventas, tiempos de preparación y pedidos por canal. |
| CUS-24 y CUS-25 | PIN, bloqueo por pantalla, acceso por rol, cierre manual y cierre por inactividad. |

La prueba de carga usa 20 clientes y 50 pedidos activos en PostgreSQL nativo. Mide el tiempo desde el envío del cambio hasta que cada cliente lee el nuevo estado y mide la reconexión. La disponibilidad durante el horario real requiere medición en una instalación del restaurante.

## Publicar una versión de prueba con Supabase y Vercel

Usa un proyecto Supabase nuevo para las pruebas. Los usuarios que entren por el enlace compartirán las mismas mesas y pedidos de esa base. El perfil local de la laptop tiene su propia base.

### 1. Crear la base en Supabase

1. Crea un proyecto como `kds-pruebas`. Guarda en privado la contraseña de la base de datos. [Crear proyecto](https://supabase.com/dashboard/new)
2. En el proyecto, abre **Connect** y copia el URI de **Session pooler** para aplicar las migraciones desde tu laptop. Sustituye `[YOUR-PASSWORD]` por la contraseña de la base. Si incluye caracteres reservados para URL, codifica la contraseña antes de incorporarla. Guarda aparte el URI de **Transaction pooler** para Vercel. [Conexiones y modos del pooler](https://supabase.com/docs/guides/database/connecting-to-postgres)
3. En la raíz de este proyecto, crea un archivo `.env.nube` con estos nombres. Elige cuatro PIN privados y distintos de seis cifras. Puedes generar `KDS_SECRET` con `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"` en tu terminal. Conserva ese valor porque el servidor lo usa para verificar los PIN.

```dotenv
DATABASE_URL="URI_DEL_SESSION_POOLER"
KDS_SECRET="CLAVE_ALEATORIA_GENERADA"
KDS_ADMIN_PIN=""
KDS_PIN_MESERO=""
KDS_PIN_COCINERO=""
KDS_PIN_CAJERO=""
```

Activa la verificación TLS de la conexión. Si usas el certificado que proporciona Supabase, configura `DATABASE_CA` con el PEM y deja los parámetros `sslmode` y `sslrootcert` fuera del URI para que el controlador use ese certificado. Si la cadena ya se valida con las autoridades de confianza de Node, usa `sslmode=verify-full`. [Configurar SSL en Supabase](https://supabase.com/docs/guides/platform/ssl-enforcement) · [TLS en node-postgres](https://node-postgres.com/features/ssl)

En PowerShell, ejecuta el siguiente comando desde la raíz. Aplica el esquema y las migraciones, carga los datos ficticios en una base vacía y programa la limpieza periódica con Supabase Cron.

```powershell
node --env-file=.env.nube scripts/setup.ts --pruebas --supabase-cron
```

### 2. Publicar en Vercel

Desde esa misma carpeta, ejecuta los siguientes comandos. Completa el inicio de sesión en tu navegador y elige crear un proyecto, por ejemplo `kds-pruebas`.

```powershell
npx.cmd vercel login
npx.cmd vercel link
```

En **Vercel → proyecto → Settings → Environment Variables**, agrega para **Production** `DATABASE_URL` con el URI del **Transaction pooler**, `KDS_SECRET` con el mismo valor de `.env.nube` y `DATABASE_CA` si configuraste un certificado específico. El código toma el dominio HTTPS de Vercel. Si usas un dominio propio que no aparece como dominio principal, configura también `PUBLIC_ORIGIN` con su origen exacto, sin barra final. La contraseña y las claves se guardan en las variables del servidor. [Vincular proyecto](https://vercel.com/docs/cli/link) · [Variables de entorno](https://vercel.com/docs/environment-variables)

Publica con este comando. La configuración de Vite y el enrutamiento de la API ya están en `vercel.json`.

```powershell
npx.cmd vercel --prod
```

### 3. Verificar y compartir

1. Abre `/api/salud` en el dominio que imprimió Vercel. Debe devolver `{"estado":"disponible"}`.
2. Abre el dominio principal en una ventana privada. Entra con el PIN de mesero, registra una comanda y comprueba con el PIN de cocina que aparece en su estación. Para mantener los dos roles abiertos a la vez, usa dos perfiles de navegador.
3. Comparte el enlace y los PIN de los roles que quieres que prueben. Entrega el de administración solo a quien vaya a probar ese módulo. Si Vercel muestra su propia pantalla de acceso a los invitados, revisa **Settings → Deployment Protection** para ese proyecto de pruebas. [Protección de despliegues](https://vercel.com/docs/deployment-protection)

La instalación de Vercel consulta las actualizaciones cada dos segundos. La instalación local usa WebSocket. Supabase conserva sesiones, reservas y pagos aunque dos peticiones seguidas lleguen a instancias diferentes.

### Actualizaciones desde GitHub

El proyecto de pruebas de Vercel está vinculado al [repositorio del KDS](https://github.com/Bryvsqz/kds-pruebas). Cuando un cambio llega a `main`, Vercel publica una nueva versión en el [sitio de pruebas](https://kds-pruebas.vercel.app/).

Si un cambio añade una migración, aplícala a la base de pruebas antes de publicar el código que la necesita. El despliegue de Vercel compila el código y conserva las variables de entorno configuradas en el proyecto.
