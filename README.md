# Calculadora de Préstamos — Fácil y rápido

Aplicación web progresiva (PWA) instalable en celulares y computadoras, diseñada para calcular préstamos en Lempiras (`L.`) de forma rápida, cómoda y sin saturación visual.

## Archivos incluidos en el repositorio

- `index.html`: Estructura principal optimizada para pantalla de celular.
- `styles.css`: Diseño minimalista en blanco y verde `#00B050` con sus variantes tonales.
- `app.js`: Motor financiero, memoria persistente en dispositivo (`localStorage`) y comparador de préstamos.
- `manifest.json`: Configuración PWA para instalar la app en Android e iOS.
- `sw.js`: Service Worker para carga rápida y soporte sin conexión.
- `icon-192.png` y `icon-512.png`: Íconos oficiales de la aplicación en dimensiones 192x192 px y 512x512 px.

## Publicación en GitHub Pages

1. Sube todos los archivos (`index.html`, `styles.css`, `app.js`, `manifest.json`, `sw.js`, `icon-192.png`, `icon-512.png` y `README.md`) a la raíz de tu repositorio en GitHub.
2. Ve a **Settings → Pages**.
3. En **Source / Branch**, selecciona `main` y `/ (root)` y guarda los cambios.
4. Al abrir el enlace desde un celular, el navegador permitirá **Instalar la app / Agregar a pantalla de inicio** usando `icon-192.png` y `icon-512.png`.
