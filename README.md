# Portfolio Broker

Tracker de cartera para CEDEARs, acciones argentinas, bonos, FCI, cripto y cualquier otro activo,
pensado alrededor de **importar el historial real del broker** en vez de cargarlo a mano.

Todo corre en el navegador: no hay backend, no hay login, no se sube nada a ningún servidor. Los
datos viven en el `localStorage` de tu navegador y se exportan a JSON desde Ajustes.

👉 **https://facubelini.github.io/portfolio-broker/**

## Qué hace

- **Importa el CSV de movimientos del broker** (`movimientos_cuenta.csv`, separado por `;` y con
  números en formato argentino). Reconoce compras, ventas, compras de dólar MEP, suscripciones y
  rescates de FCI, depósitos, extracciones, cauciones, dividendos en efectivo y en especie, y notas
  de crédito/débito. Los duplicados se detectan por número de ticket y comprobante, así que podés
  reimportar el mismo archivo sin miedo.
- **Importa el reporte de tenencias** (`portfolio_report_AAAAMMDD.csv`) y lo usa para conciliar.
- **Conecta con la API de InvertirOnline** (opcional) para traer operaciones y tenencias sin CSV.
- **Concilia** lo que el broker dice que tenés contra lo que sale de tus movimientos, y carga con un
  clic las **posiciones y el saldo iniciales** cuando el export no arranca desde la apertura de la
  cuenta.
- **Costeo FIFO** con comisiones, derechos de mercado e IVA incluidos; P&L realizado y no realizado;
  TIR anualizada sobre todo el capital aportado.
- **Precios en vivo** de data912 (CEDEARs, acciones ARG, bonos, letras, ON), Binance (cripto) y
  dolarapi (CCL/MEP/oficial), con refresco cada minuto y precio manual como respaldo.
- **Carga manual** de cualquier movimiento, incluidas transferencias de cripto que entran o salen de
  un exchange.

## Decisiones de cálculo

Estas son las que definen los números, y todas están cubiertas por pruebas:

| Tema | Cómo se resuelve |
| --- | --- |
| Costo de cada lote | Sale de la columna `total`, o sea del efectivo realmente desembolsado, con comisiones, derechos e IVA adentro. |
| Bonos y FCI | Los bonos cotizan por cada 100 nominales y los FCI por cada 1000 cuotapartes. El divisor se **deduce** del reporte de tenencias (`cantidad × precio / total`) y se puede editar por instrumento en Ajustes. |
| Orden de las operaciones | Dentro de un mismo día se procesan primero las que suman tenencia. El CSV no trae hora, y hay round trips donde la venta tiene número de ticket más bajo que la compra: procesarla antes dejaría una venta sin lote previo, con costo cero. |
| Dividendos | Se usa el neto, porque la retención de ganancias no viene desglosada en las columnas de gastos. |
| Dividendos en especie | La fila de «dividendos en especie» sólo aporta la retención; la especie entra por la fila de «nota de crédito conversión». Así no se cuenta dos veces. |
| Cauciones | Las dos patas se registran como movimientos de caja. La diferencia queda naturalmente como interés ganado. |
| TIR | Cuenta depósitos, extracciones, el saldo inicial y el costo de las posiciones iniciales. Sin las dos últimas, una cuenta con historial parcial muestra un rendimiento absurdamente alto. |

## Conectar con IOL

**Sólo funciona corriendo la app en tu máquina.** En la versión publicada no, y la razón no es
arreglable desde acá.

`api.invertironline.com` responde el preflight `OPTIONS` y manda `access-control-allow-origin`…
**pero sólo en las respuestas de error.** Comprobado desde el navegador el 2026-08-06, mismo host y
misma página:

| Pedido | Header | Resultado en el browser |
| --- | --- | --- |
| `GET /api/v2` → `404` | sí | se lee bien |
| `GET /` → `200` | **no** | **`Failed to fetch`** |

Es el patrón de OWIN/ASP.NET, donde el header lo agrega el handler de errores y no el camino feliz.
La consecuencia es una trampa de diagnóstico: con credenciales inválidas todo anda (el `401` se lee),
y el login se corta **justo cuando sale bien**, porque el `200` con el token viene sin el header. El
síntoma es un `Failed to fetch` que parece de red o de credenciales y no es ninguna de las dos.

### La solución: proxy local

Con `npm run dev`, el dev server expone `/iol` → `api.invertironline.com` (ver `vite.config.ts`). El
pedido deja de ser cross-origin —el navegador habla con el dev server y es Node quien llama a IOL,
donde CORS no existe— y el login se completa. Verificado: el mismo `200` que el browser bloqueaba se
lee entero a través del proxy.

La contraseña **no sale de tu máquina** más que hacia IOL: el proxy es tuyo, no hay intermediario de
terceros. `src/lib/iol.ts` elige la base según `import.meta.env.DEV`, así que el modo se activa solo.

```bash
npm run dev
```

### Diagnóstico incorporado

El botón **«Probar conexión»** prueba por capas con credenciales inventadas y, si cargaste las tuyas,
repite el login en `mode: 'no-cors'`. Y si el login falla, `iolLogin` corre esa comprobación **solo**
antes de mostrar el error, para no mandarte a revisar extensiones y VPNs cuando el problema es de
IOL. Con proxy esos pasos se saltean, porque ahí un fallo sí es de credenciales.

Si preferís no usar la API, la **importación por CSV** cubre lo mismo y no depende de nada de esto.

El único método de autenticación que ofrece es OAuth2 *password grant*: usuario y contraseña de la
cuenta. **No hay API keys de sólo lectura.** Por eso:

- La contraseña se usa una sola vez para pedir el token y no se guarda en ningún lado.
- Los tokens van a `sessionStorage` y se borran al cerrar la pestaña.
- «Recordar sesión» guarda **sólo el refresh token** en `localStorage`, nunca la contraseña.
- El módulo es de lectura: no implementa ningún endpoint de `/api/v2/operar/*`, a propósito.

Si preferís no poner la clave del broker en una web, la importación por CSV cubre lo mismo.

## Desarrollo

```bash
npm install
npm run dev      # http://localhost:5181/portfolio-broker/
npm test         # pruebas del parser y del motor de cálculo
npm run build
```

`npm test` corre contra los CSV reales si los encuentra en tu carpeta `Downloads`; si no están,
corre igual las pruebas de parseo de números, fechas y nombres de instrumentos. También acepta rutas:

```bash
npx tsx scripts/test-calculos.ts ruta/movimientos.csv ruta/portfolio_report.csv
```

Para probar la UI con datos reales sin pasar por el uploader:

```bash
npx tsx scripts/seed-local.ts > public/seed-dev.json
```

y en la consola del navegador:

```js
fetch('/portfolio-broker/seed-dev.json').then(r => r.text()).then(t => {
  localStorage.setItem('pb.datos.v1', t)
  location.reload()
})
```

## Stack

React 19 + TypeScript + Vite + Tailwind v4 + React Router (HashRouter, para que funcione en GitHub
Pages) + Recharts + Framer Motion. Deploy automático por GitHub Actions en cada push a `main`.

## Aviso

Herramienta personal de seguimiento. Los precios son informativos y pueden tener demora según la
fuente. No es asesoramiento financiero.
