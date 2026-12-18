#!/usr/bin/env node
/**
 * Descarga los modelos ONNX de PP-OCRv5 mobile para auto-hospedarlos.
 *
 * Auto-hospedarlos importa por tres razones:
 *  - el service worker puede precachearlos, que es lo que hace que la PWA
 *    funcione sin conexion;
 *  - evita depender en tiempo de ejecucion de un CDN de terceros;
 *  - la latencia desde Europa al host de Baidu es mala.
 *
 * El host oficial es lento y a veces corta la conexion (unos 300 KB/s desde
 * fuera de China), asi que cada modelo se descarga de uno en uno, con un
 * plazo amplio y varios reintentos.
 *
 * Cada fichero se comprueba contra su SHA-256. Asi un corte a medias, una
 * pagina de error o un cambio inesperado en el servidor no acaban servidos
 * como si fueran el modelo.
 *
 * Que pasa si aun asi falla:
 *  - En local y en los checks de CI el build sigue: la app cae al CDN oficial
 *    del SDK, que funciona con conexion.
 *  - Con REQUIRE_LOCAL_MODELS=1 (el despliegue a GitHub Pages) el build
 *    FALLA. Es a proposito: un despliegue sin modelos locales rompe en
 *    silencio el uso sin conexion. Es mejor que se quede publicada la version
 *    anterior, que si funciona, y que el fallo se vea en Actions.
 *
 * Modelos: PaddleOCR PP-OCRv5 mobile (Apache-2.0), host oficial de PaddleX.
 */
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile, stat, rename } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = join(ROOT, 'public', 'models');
const BASE = 'https://paddle-model-ecology.bj.bcebos.com/paddlex/official_inference_model/paddle3.0.0';

/**
 * Las huellas se tomaron de los ficheros del host oficial. La del
 * reconocedor coincide con la copia desplegada en septiembre de 2026, asi
 * que el servidor no las ha cambiado desde entonces.
 */
const MODELS = [
  {
    name: 'PP-OCRv5_mobile_det',
    file: 'PP-OCRv5_mobile_det_onnx_infer.tar',
    sha256: '781056046c9ed77a15c94681605db6a0f62317c2e9cce6931c71da2478d4bc30',
  },
  {
    name: 'PP-OCRv5_mobile_rec',
    file: 'PP-OCRv5_mobile_rec_onnx_infer.tar',
    sha256: 'f7e792bc836f36e7ef895ad47c426d75b0b75b1650caa6d63fe9418441ffba8c',
  },
];

/** Por intento. A 300 KB/s el reconocedor (16,7 MB) tarda casi un minuto. */
const TIMEOUT_MS = 300_000;
const ATTEMPTS = 4;

const required = process.env.REQUIRE_LOCAL_MODELS === '1';

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

/** Un fichero ya presente solo vale si su huella es la esperada. */
async function alreadyDownloaded(path, expected) {
  try {
    await stat(path);
    return sha256(await readFile(path)) === expected;
  } catch {
    return false;
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function fetchOnce(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return Buffer.from(await res.arrayBuffer());
  } catch (err) {
    if (err.name === 'AbortError') throw new Error(`sin terminar en ${TIMEOUT_MS / 1000} s`);
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function download(model) {
  const dest = join(OUT_DIR, model.file);

  if (await alreadyDownloaded(dest, model.sha256)) {
    console.log(`  ya presente  ${model.file}`);
    return true;
  }

  const url = `${BASE}/${model.file}`;

  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    try {
      const bytes = await fetchOnce(url);
      const hash = sha256(bytes);
      if (hash !== model.sha256) {
        throw new Error(`huella inesperada (${bytes.length} B, sha256 ${hash.slice(0, 12)}…)`);
      }
      // Se escribe aparte y se renombra: un build interrumpido nunca deja un
      // .tar a medias con el nombre bueno.
      await writeFile(`${dest}.part`, bytes);
      await rename(`${dest}.part`, dest);
      console.log(`  descargado   ${model.file} (${(bytes.length / 1024 / 1024).toFixed(1)} MB)`);
      return true;
    } catch (err) {
      console.warn(`  intento ${attempt}/${ATTEMPTS} ${model.file}: ${err.message}`);
      if (attempt < ATTEMPTS) await sleep(2_000 * 2 ** (attempt - 1));
    }
  }

  console.warn(`  FALLO        ${model.file}`);
  return false;
}

async function main() {
  await mkdir(OUT_DIR, { recursive: true });
  console.log('Modelos PP-OCRv5 mobile:');

  // De uno en uno: en paralelo se reparten un ancho de banda ya escaso y los
  // dos rozan el plazo a la vez.
  const results = [];
  for (const model of MODELS) results.push(await download(model));
  const complete = results.every(Boolean);

  // El manifest es el contrato con el runtime: solo si dice "local" la app
  // usa los ficheros de public/models/.
  await writeFile(
    join(OUT_DIR, 'manifest.json'),
    JSON.stringify(
      {
        source: complete ? 'local' : 'remote',
        generatedAt: new Date().toISOString(),
        models: MODELS.map((m, i) => ({
          name: m.name,
          file: m.file,
          sha256: m.sha256,
          available: results[i],
        })),
      },
      null,
      2,
    ),
  );

  if (complete) {
    console.log('Listo: los modelos se serviran en local y la PWA funcionara sin conexion.');
    return;
  }

  if (required) {
    console.error(
      '\nREQUIRE_LOCAL_MODELS=1 y faltan modelos: se detiene el build para no\n' +
        'publicar una version que no puede escanear sin conexion.\n',
    );
    process.exit(1);
  }

  console.warn(
    '\nNo se pudieron auto-hospedar los modelos.\n' +
      'La app seguira funcionando descargandolos del CDN oficial de PaddleX,\n' +
      'pero NO podra escanear sin conexion. Vuelve a ejecutar `npm run fetch-models`\n' +
      'cuando tengas salida a paddle-model-ecology.bj.bcebos.com.\n',
  );
}

main().catch((err) => {
  if (required) {
    console.error(`fetch-models: ${err.message}`);
    process.exit(1);
  }
  console.warn(`fetch-models: ${err.message} (se continua sin modelos locales)`);
});
