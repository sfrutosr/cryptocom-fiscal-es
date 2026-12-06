# Crypto.com Fiscal ES · Analizador FIFO y Guía Renta Web (IRPF España)

[![Abrir Web](https://img.shields.io/badge/Abrir_App_en_Vivo-GitHub_Pages-0ea5e9?style=for-the-badge)](https://sfrutosr.github.io/cryptocom-fiscal-es/)
[![Privacidad](https://img.shields.io/badge/Privacidad-100%25_Local_(RAM)-10b981?style=for-the-badge)](#privacidad-y-seguridad)
[![Licencia](https://img.shields.io/badge/Licencia-GPL--3.0-6366f1?style=for-the-badge)](./LICENSE)

**👉 Usa la herramienta directamente aquí (gratis y sin registro):**  
### [https://sfrutosr.github.io/cryptocom-fiscal-es/](https://sfrutosr.github.io/cryptocom-fiscal-es/)

Aplicación web **100% estática (client-side)** para analizar uno o varios extractos CSV exportados desde la app de **Crypto.com**, calcular saldos y plusvalías/minusvalías bajo el criterio **FIFO** y obtener el resumen exacto de casillas para el borrador de **Renta Web (IRPF España - AEAT)**.

> **¿Quieres probarla antes sin subir tus datos?** Entra en el enlace de arriba y pulsa **«Probar con extracto CSV de ejemplo (2024–2026)»**.

---

## Privacidad y Seguridad

- **100% en la memoria de tu navegador (RAM):** Tus extractos CSV nunca se envían a ningún servidor externo ni a APIs de terceros.
- **Código abierto y auditable:** Al ser una web estática sin backend, cualquiera puede revisar exactamente qué hace el código aquí mismo en GitHub.
- **Sin persistencia oculta:** No se guarda nada en `localStorage` ni `sessionStorage` de forma automática.
- **Control total:** Solo si pulsas explícitamente **«Guardar sesión en este navegador»** se almacenará en tu dispositivo; el botón **«Limpiar datos»** borra por completo la memoria RAM, los gráficos y cualquier sesión guardada.

---

## Funcionalidades principales

1. **Soporte multi-CSV con deduplicación automática:**
   - Arrastra o selecciona **varios archivos CSV a la vez** (por ejemplo, `2023.csv`, `2024.csv`, `2025.csv`, `2026.csv`) o añade más archivos sobre la marcha.
   - Si tus exportaciones tienen fechas solapadas, las filas duplicadas se detectan y omiten automáticamente.

2. **Resumen Desglosado por Moneda (por Año Fiscal):**
   - Selector dinámico de ejercicio fiscal (2024, 2025, 2026...).
   - Saldo inicial y final del año (hasta 8 decimales con tipografía tabular `tabular-nums`).
   - Total comprado/adquirido, vendido/permutado, coste FIFO imputado, plusvalía/minusvalía neta y rendimientos generados en EUR.

3. **Guía para el Borrador de Renta Web (AEAT - España):**
   - **Base del Ahorro — Transmisiones de monedas virtuales (`Casillas 1800, 1804 y 1806`):** Desglose moneda a moneda con valor de transmisión, valor de adquisición FIFO y ganancia o pérdida patrimonial neta.
   - **Base del Ahorro — Rendimientos del Capital Mobiliario (`Casilla 0033`):** Suma en EUR de intereses de staking on-chain (`finance.dpos.*`), Crypto Earn, Card Stake y Supercharger, fijando ese valor como coste FIFO de las nuevas unidades recibidas.
   - **Base General — Ganancias Patrimoniales que NO derivan de transmisión (`Casilla 0304`):** Suma en EUR de cashback de tarjeta, reembolsos, referidos y premios (restando automáticamente las devoluciones `*_reverted`), fijando igualmente ese valor como coste FIFO.
   - **Desglose por `Transaction Kind`** dentro de cada casilla para auditar cada céntimo.
   - Botón **«Copiar importes para Renta Web»** y descarga de **informes fiscales detallados (.CSV y .TXT)** operación por operación con el detalle de lotes FIFO consumidos para justificar el cálculo ante una posible comprobación de Hacienda.

4. **Clasificador de `Transaction Kind` y Dashboard Analítico:**
   - Compras con tarjeta/fiat (`crypto_purchase`, `viban_purchase`, `recurring_buy_order`).
   - Permutas cripto-a-cripto (`crypto_exchange`): venta FIFO de la moneda origen al valor de mercado en EUR + compra simultánea de la moneda destino por ese mismo valor.
   - Ventas a fiat y gastos/recargas con tarjeta (`crypto_viban_exchange`, `viban_sell`, `card_top_up`, etc.).
   - Bloqueos internos de staking/Earn no tributables (`finance.dpos.staking.crypto_wallet`, `crypto_earn_program_created`, `lockup_lock`, etc.).
   - Depósitos y retiradas externas (`crypto_deposit`, `crypto_withdrawal`) con selector de criterio para depósitos externos (`0,00 €` conservador vs valor de mercado estimado).
   - **Detección automática de tipos desconocidos:** Cualquier `Transaction Kind` no reconocido se agrupa en **«Otros»** con un aviso destacado para revisarlo.
   - Tarjetas KPI, gráfico mensual (Compras Fiat vs Rendimientos/Recompensas EUR) e historial filtrable con modal inspector de lotes FIFO.

---

## Cómo exportar tus CSV desde Crypto.com

1. Abre la app de **Crypto.com**.
2. Asegúrate en **Ajustes → Moneda de pago/visualización** de tener seleccionado **EUR (€)** para que `Native Currency` se exporte en euros.
3. Ve a **Cuentas (Accounts)** y pulsa el icono de **Historial de transacciones** (esquina superior derecha).
4. Pulsa **Exportar**, selecciona **Crypto Wallet** y descarga el rango completo de fechas desde tu primera operación hasta hoy (si abarca varios años, puedes exportar un CSV por año y subirlos todos juntos a la web).

---

## ¿Te aparece un `Transaction Kind` desconocido?

Crypto.com añade periódicamente nuevos nombres internos de operación. Si te aparece alguno en el aviso amarillo de **«Otros»**:
- Puedes abrir un **[Issue en este repositorio](https://github.com/sfrutosr/cryptocom-fiscal-es/issues)** indicando el `Transaction Kind` exacto y a qué operación corresponde para añadirlo a la herramienta.
- O si usas tu propia copia, añádelo directamente en `TRANSACTION_KIND_RULES` dentro de [taxMapper.js](./taxMapper.js).

---

## Estructura del proyecto

```text
.
├── index.html       # Interfaz principal (HTML5 + Tailwind CSS, PapaParse y Chart.js vía CDN)
├── app.js           # Controlador en RAM, soporte multi-CSV, filtros, gráficos y privacidad
├── fifoEngine.js    # Motor de colas FIFO por moneda, permutas y snapshots anuales
├── taxMapper.js     # Reglas de clasificación de Transaction Kind e informes AEAT (CSV/TXT)
├── .gitignore       # Protección para evitar subir archivos CSV personales al repositorio
├── LICENSE          # Licencia GNU GPL-3.0
└── README.md        # Documentación del proyecto
```

---

## Ejecutar en local

Al utilizar módulos ES6 (`<script type="module">`), abre un servidor estático local en la carpeta del proyecto:

```bash
python3 -m http.server 8080
```

Después abre `http://localhost:8080` en tu navegador. Para detenerlo, pulsa `Ctrl + C` en la Terminal.

---

## Licencia y Aviso Fiscal

Distribuido bajo licencia **GNU General Public License v3.0 (GPL-3.0)**.

> **Aviso legal y fiscal:** Esta herramienta es estrictamente orientativa y no constituye asesoramiento fiscal oficial. Verifica siempre la numeración vigente de las casillas en Renta Web (AEAT) y ten en cuenta que en España el criterio FIFO se aplica de manera global por contribuyente para cada criptomoneda en el conjunto de todos sus exchanges y wallets.
