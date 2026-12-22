#!/usr/bin/env node
/**
 * Genera los iconos de la PWA a partir de un unico SVG.
 *
 * Se generan en vez de commitearse como binarios para que cambiar el logo sea
 * editar un SVG y volver a ejecutar el script.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DEST = join(ROOT, 'public', 'icons');

/** Mismos trazos que components/Logo.tsx; juntos ocupan 60x70 desde (12, 6). */
const LEFT = 'M12 14a8 8 0 0 1 8-8h17v70l-5.5-5-6 5-6-5-5 5-2.5-2.3Z';
const RIGHT = 'M47 6h17a8 8 0 0 1 8 8v59.7l-2.5 2.3-5-5-6 5-6-5-5.5 5Z';

/** El ticket partido, centrado sobre tinta. `height` es su alto sobre 512. */
function logoSvg({ height, radius = 0 }) {
  const scale = height / 70;
  const x = 256 - 42 * scale;
  const y = 256 - 41 * scale;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
  <rect width="512" height="512" rx="${radius}" fill="#1b1d1f"/>
  <g transform="translate(${x.toFixed(2)} ${y.toFixed(2)}) scale(${scale.toFixed(4)})">
    <path d="${LEFT}" fill="#ffffff"/>
    <path d="${RIGHT}" fill="#8e9095"/>
  </g>
</svg>
`;
}

async function main() {
  await mkdir(DEST, { recursive: true });

  // A sangre: iOS y Android ponen ellos la forma del icono.
  const standard = Buffer.from(logoSvg({ height: 300 }));
  // Maskable: Android recorta hasta un 20% por cada lado, asi que el dibujo
  // tiene que caber dentro de la "zona segura" central.
  const maskable = Buffer.from(logoSvg({ height: 230 }));

  // El de la pestaña del navegador no lo recorta nadie: lleva sus esquinas.
  await writeFile(join(DEST, 'icon.svg'), logoSvg({ height: 300, radius: 116 }));

  const outputs = [
    { file: 'icon-192.png', size: 192, source: standard },
    { file: 'icon-512.png', size: 512, source: standard },
    { file: 'icon-maskable-512.png', size: 512, source: maskable },
    // iOS guarda este icono en cache por su direccion: si cambia el dibujo,
    // hay que cambiar tambien el nombre (y el enlace de index.html).
    { file: 'apple-touch-icon-v2.png', size: 180, source: standard },
  ];

  for (const { file, size, source } of outputs) {
    await sharp(source).resize(size, size).flatten({ background: '#1b1d1f' }).png().toFile(join(DEST, file));
    console.log(`  generado  icons/${file}`);
  }
}

main().catch((err) => {
  console.error(`make-icons: ${err.message}`);
  process.exitCode = 1;
});
