// Revisa si hay citas DIAN: Persona natural -> Videoatención -> Devoluciones.
// Solo consulta: no agenda ni escribe datos. Avisa al iPhone por ntfy si hay citas.
const { chromium } = require('playwright');

const URL = 'https://agendamiento.dian.gov.co/';
const TOPIC = process.env.NTFY_TOPIC;
const PRUEBA = process.env.PRUEBA === 'true';
const SIN_CITAS_TXT = /No se encontraron especialidades/i;

async function avisar(title, message, priority = 5) {
  if (!TOPIC) throw new Error('Falta el secreto NTFY_TOPIC');
  const r = await fetch('https://ntfy.sh/', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ topic: TOPIC, title, message, priority, tags: ['calendar'], click: URL }),
  });
  if (!r.ok) throw new Error(`ntfy respondió ${r.status}`);
}

async function esperarCarga(page) {
  // El sitio muestra "Cargando" mientras consulta; esperamos a que desaparezca.
  await page.waitForTimeout(1500);
  await page.getByText('Cargando', { exact: true })
    .waitFor({ state: 'hidden', timeout: 60000 }).catch(() => {});
  await page.waitForTimeout(1500);
}

async function clic(page, texto) {
  // La página tiene textos repetidos ocultos: hacemos clic en el primero visible.
  const todos = page.getByText(texto);
  const limite = Date.now() + 60000;
  while (Date.now() < limite) {
    const n = await todos.count();
    for (let i = 0; i < n; i++) {
      const el = todos.nth(i);
      if (await el.isVisible().catch(() => false)) {
        await el.click();
        await esperarCarga(page);
        return;
      }
    }
    await page.waitForTimeout(1000);
  }
  throw new Error(`No apareció visible: ${texto}`);
}

(async () => {
  if (PRUEBA) {
    await avisar('Prueba DIAN', 'Las notificaciones funcionan. Te avisaré cuando haya citas.', 3);
    console.log('Notificación de prueba enviada');
  }

  const browser = await chromium.launch();
  const page = await browser.newPage({ locale: 'es-CO', viewport: { width: 1280, height: 900 } });
  const respuestas = [];
  let registrar = false;
  page.on('response', async (res) => {
    if (registrar && res.url().includes('ValidadorValidar')) {
      try { respuestas.push(await res.text()); } catch {}
    }
  });

  try {
    await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 90000 });
    await clic(page, 'Agendar cita');
    await clic(page, /Persona\s*Natural/i);
    await clic(page, 'Videoatención');
    registrar = true;
    await clic(page, /^\s*Devoluciones\.?\s*$/);

    // Damos tiempo a que aparezca el resultado (modal o siguiente paso).
    const modal = page.getByText(SIN_CITAS_TXT).first();
    const hayModal = await modal.waitFor({ state: 'visible', timeout: 30000 })
      .then(() => true).catch(() => false);
    await page.screenshot({ path: 'captura.png', fullPage: true });

    const cuerpo = respuestas.join('\n');
    const noEncontro = /manejadorNoEncontroColas|\\?"Encontrado\\?"\s*:\s*false/.test(cuerpo);
    const encontro = /\\?"Encontrado\\?"\s*:\s*true/.test(cuerpo);
    console.log('Modal sin citas:', hayModal, '| Respuestas:', respuestas.length,
      '| Encontrado=true:', encontro, '| NoEncontro:', noEncontro);

    if (hayModal || (noEncontro && !encontro)) {
      console.log('Sin citas por ahora.');
    } else if (encontro) {
      const texto = (await page.locator('body').innerText()).replace(/\s+/g, ' ').slice(0, 300);
      console.log('¡HAY CITAS!');
      await avisar('¡Hay citas DIAN!', `Videoatención – Devoluciones. Entra ya a agendamiento.dian.gov.co\n${texto}`, 5);
    } else {
      throw new Error('Resultado no reconocido: revisa captura.png (el sitio pudo cambiar).');
    }
  } catch (e) {
    await page.screenshot({ path: 'captura.png', fullPage: true }).catch(() => {});
    console.error(e);
    process.exitCode = 1;
  } finally {
    await browser.close();
  }
})();
