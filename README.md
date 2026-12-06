# Crypto.com Fiscal ES · Analizador FIFO y Guía Renta Web (IRPF España)

Aplicación web **100% estática (client-side)** pensada para analizar extractos CSV exportados desde la app de **Crypto.com**, calcular saldos y plusvalías/minusvalías bajo el criterio **FIFO** y generar un resumen listo para trasladar al borrador de **Renta Web (AEAT - España)**.

No requiere backend, ni Node.js en producción, ni procesos de build: puedes subir los archivos directamente a **GitHub Pages** de forma gratuita.

---

## Privacidad y Seguridad

- **100% en la memoria del navegador (RAM):** Tu CSV nunca se sube a ningún servidor externo.
- **Sin persistencia oculta:** La aplicación **no guarda nada** en `localStorage` ni en `sessionStorage` de forma automática.
- **Guardado opt-in:** Solo si pulsas explícitamente el botón **«Guardar sesión en este navegador»** se almacenará el CSV localmente en tu dispositivo.
- **Borrado inmediato:** El botón **«Limpiar datos»** vacía toda la memoria en RAM, destruye gráficos/tablas y elimina cualquier sesión guardada previamente en el navegador.

---

## Funcionalidades del MVP

1. **Resumen Desglosado por Moneda (por Año Fiscal):**
   - Selector dinámico de ejercicio fiscal (2024, 2025, 2026...).
   - Saldo inicial y final del año (hasta 8 decimales con tipografía `tabular-nums`).
   - Compras/adquisiciones, ventas/permutas, coste FIFO imputado, plusvalía/minusvalía neta y rendimientos generados en EUR.

2. **Guía para el Borrador de Renta Web (AEAT - España):**
   - **Base del Ahorro — Transmisiones de monedas virtuales (`Casillas 1800, 1804 y 1806`):** Desglose moneda a moneda con valor de transmisión, valor de adquisición FIFO y ganancia/pérdida patrimonial neta.
   - **Base del Ahorro — Rendimientos del Capital Mobiliario (`Casilla 0033`):** Suma en EUR de intereses de staking y Crypto Earn (`crypto_earn_interest_paid`, `mco_stake_reward`, etc.), fijando además ese valor como coste FIFO de las nuevas unidades recibidas.
   - **Base General — Ganancias Patrimoniales que NO derivan de transmisión (`Casilla 0304`):** Suma en EUR de cashback, reembolsos y referidos (`referral_card_cashback`, `reimbursement`, `referral_bonus`, etc.), fijando igualmente ese importe como coste FIFO.
   - Botón **«Copiar importes para Renta Web»** y descarga de **informes justificativos detallados (.CSV y .TXT)** operación por operación (con detalle de lotes FIFO consumidos) para respaldar el cálculo ante una posible comprobación de Hacienda.

3. **Clasificador Inteligente de `Transaction Kind`:**
   - Compras con tarjeta/fiat (`crypto_purchase`, `viban_purchase`, `recurring_buy_order`).
   - Permutas cripto-a-cripto (`crypto_exchange`): venta FIFO de la moneda origen al valor de mercado en EUR + compra simultánea de la moneda destino por ese mismo valor.
   - Ventas a fiat y pagos/recargas con tarjeta (`crypto_viban_exchange`, `viban_sell`, `card_top_up`, etc.).
   - Recompensas, cashback, reembolsos y staking.
   - Depósitos y retiradas externas (`crypto_deposit`, `crypto_withdrawal`) con selector de criterio para depósitos externos (`0,00 €` conservador vs valor de mercado estimado).
   - **Detección de tipos desconocidos:** Cualquier `Transaction Kind` no reconocido se agrupa en **«Otros»** y muestra un aviso destacado para revisarlo.

4. **Dashboard Analítico Complementario:**
   - 4 tarjetas KPI (Total invertido fiat, Valor de adquisición FIFO actual, Plusvalías/Minusvalías del ejercicio, Rendimientos/Recompensas).
   - Gráfico mensual (Chart.js) comparando Compras Fiat (EUR) frente a Recompensas y Rendimientos (0033 y 0304).
   - Tabla de historial filtrable por año, moneda, tipo de operación, casilla fiscal y buscador por texto, con modal inspector de lotes FIFO por operación.

---

## Estructura de Archivos

```text
.
├── index.html       # Interfaz principal (HTML5 + Tailwind CSS, PapaParse y Chart.js vía CDN)
├── app.js           # Controlador de estado en RAM, filtros, gráficos, privacidad y eventos UI
├── fifoEngine.js    # Motor de colas FIFO por moneda, permutas y snapshots anuales
├── taxMapper.js     # Reglas de clasificación de Transaction Kind y generadores de informes AEAT
└── README.md        # Documentación e instrucciones de despliegue en GitHub Pages
```

---

## Cómo exportar tu CSV desde Crypto.com

1. Abre la app de **Crypto.com**.
2. Asegúrate en **Ajustes → Moneda de pago/visualización** de tener seleccionado **EUR (€)** para que `Native Currency` se exporte en euros.
3. Ve a **Cuentas (Accounts)** y pulsa el icono de **Historial de transacciones** (reloj con símbolo `$` en la esquina superior derecha).
4. Pulsa el icono de **Exportar** (arriba a la derecha), selecciona **Crypto Wallet** y elige el rango completo de fechas desde tu primera operación hasta hoy (necesario para un cálculo FIFO exacto).
5. Descarga el archivo `.csv` y arrástralo directamente sobre la aplicación.

---

## Cómo añadir un `Transaction Kind` desconocido

Si la aplicación muestra un aviso con un `Transaction Kind` en **«Otros»**, abre [taxMapper.js](./taxMapper.js) y añade una nueva entrada dentro de `TRANSACTION_KIND_RULES`. Por ejemplo:

```js
export const TRANSACTION_KIND_RULES = {
  // ...
  mi_nuevo_tipo_reward: { category: 'REWARD_GENERAL', taxBox: 'BOX_0304' },
};
```

---

## Probar en local

Al utilizar módulos ES6 (`<script type="module">`), los navegadores bloquean las importaciones si abres `index.html` directamente con doble clic (`file://`). Inicia un servidor estático local en la carpeta del proyecto:

```bash
# Opción 1: Python 3 (incluido en macOS/Linux)
python3 -m http.server 8080

# Opción 2: Node.js
npx serve .
```

Después abre `http://localhost:8080` en tu navegador. Puedes pulsar **«Probar con extracto CSV de ejemplo (2024–2026)»** para explorar todas las pantallas al instante.

---

## Despliegue gratuito en GitHub Pages

1. **Crea un repositorio en GitHub** (público o privado si dispones de GitHub Pro/Team), por ejemplo `cryptocom-fiscal-es`.
2. **Sube los archivos** (`index.html`, `app.js`, `fifoEngine.js`, `taxMapper.js` y `README.md`) a la rama `main`:
   ```bash
   git init
   git add index.html app.js fifoEngine.js taxMapper.js README.md
   git commit -m "MVP inicial: analizador FIFO Crypto.com para Renta Web"
   git branch -M main
   git remote add origin https://github.com/TU_USUARIO/cryptocom-fiscal-es.git
   git push -u origin main
   ```
3. En tu repositorio de GitHub, ve a **Settings → Pages**.
4. En **Build and deployment → Source**, elige **Deploy from a branch**.
5. Selecciona la rama **`main`** y la carpeta **`/ (root)`**, y pulsa **Save**.
6. Tras 1–2 minutos, tu aplicación estará disponible en:
   `https://TU_USUARIO.github.io/cryptocom-fiscal-es/`

---

> **Aviso legal y fiscal:** Esta herramienta es estrictamente orientativa y no constituye asesoramiento fiscal oficial. Verifica siempre la numeración vigente de las casillas en Renta Web (AEAT) y ten en cuenta que en España el criterio FIFO se aplica de manera global por contribuyente para cada criptomoneda en el conjunto de todos sus exchanges y wallets.
