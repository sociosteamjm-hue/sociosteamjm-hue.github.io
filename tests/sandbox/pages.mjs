import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { password, code } from './database.mjs';

const read = file => readFileSync(new URL('../../' + file, import.meta.url), 'utf8');
const logo = 'data:image/webp;base64,' + readFileSync(new URL('../../assets/team-jm.webp', import.meta.url)).toString('base64');

// Fail the build if a change to the actual pages breaks a sandbox substitution.
function replace(source, before, after) {
  if (!source.includes(before)) throw new Error('Missing source text: ' + before);
  return source.replace(before, () => after);
}

function publicPage(doc) {
  doc.querySelector('.public-footer').textContent = 'Team JM · Teste local · Sem pagamentos reais';
  doc.querySelector('#public-iban').textContent = 'PT00 TESTE 0000 0000 0000 0000 0';
  doc.querySelector('#public-transfer p:last-child').textContent = 'IBAN fictício. Não transfira dinheiro.';
  doc.querySelector('#public-mbway').textContent = 'MB WAY · Simulação sem número de destino.';
  doc.querySelector('#public-cash-note').textContent = 'Simule a entrega em dinheiro ao aprovar o pedido.';
  doc.querySelector('#public-request-form .request-choice').insertAdjacentHTML('afterend',
    '<button type="button" class="text-button field-wide" id="sample">Preencher com dados de teste</button>');
  doc.querySelector('#public-success').insertAdjacentHTML('beforeend',
    '<p>Para rever o pedido, abra Gestão na barra de teste e escolha Pedidos.</p>');
  let script = read('public.js');
  const substitutions = [
    ['Faça o pagamento antes de enviar o pedido. Se já pagou, indique os dados desse pagamento.',
      'Simule o pagamento com dados fictícios. Não envie dinheiro.'],
    ['Envie o pedido e entregue o dinheiro à equipa.', 'Envie o pedido e simule a entrega na área de gestão.'],
    ['Entregue a quota à equipa da Team JM. A adesão será analisada após a confirmação da entrega.',
      'Simule a confirmação do pagamento em dinheiro na área de gestão.'],
    ['963 069 801', 'contacto de teste'],
    ["response.email_status === 'sent'", "response.email_status === 'simulated'"],
    ['Enviámos um email de confirmação com os dados de pagamento. Verifique também a pasta de spam.',
      'Pedido guardado apenas neste separador. Nenhum email foi enviado.']
  ];
  for (const [before, after] of substitutions) script = replace(script, before, after);
  return script + `
    let sampleNumber = 0;
    document.getElementById('sample').onclick = () => {
      const field = key => document.getElementById('public-' + key);
      const type = field('request-type').value;
      const quota = type === 'quota';
      const n = ++sampleNumber;
      const sample = {
        name: quota ? 'Leonor Silva' : 'Sofia Exemplo ' + n,
        email: quota ? 'leonor@example.invalid' : 'sofia' + n + '@example.invalid',
        address: 'Rua de Exemplo, ' + (quota ? 1 : 10 + n),
        locality: 'Batalha', 'payment-reference': 'TESTE-' + n,
        'payment-date': field('payment-date').max, 'member-number': '1', amount: '25.00'
      };
      for (const [key, value] of Object.entries(sample)) {
        if (!field(key).disabled) field(key).value = value;
      }
      field('consent').focus();
    };
  `;
}

function internalPage(doc) {
  doc.querySelector('.print-brand div').innerHTML = '<strong>TEAM JM · TESTE</strong><span>Sem valor fiscal</span>';
  doc.querySelector('.print-receipt-declaration').textContent = 'Simulação. Este documento não comprova qualquer pagamento.';
  doc.querySelector('#receipt-print-sheet footer').textContent = 'EXEMPLAR DE TESTE · SEM VALOR FISCAL';
  doc.querySelector('#request-decision-options p.form-hint:not([id])').textContent = 'Os envios de email são simulados.';
  doc.querySelector('#forgot-password').hidden = true;
  // The demo and live site may share a Pages origin. Only the role selector
  // should supply credentials here, never a real account or saved password.
  for (const input of doc.querySelectorAll('#login-email, #login-password')) {
    input.readOnly = true;
    input.removeAttribute('name');
  }
  doc.querySelector('#login-form').insertAdjacentHTML('afterbegin', `
    <label class="field"><span>Perfil de teste</span>
      <select id="demo-role">
        <option value="admin">Administrador</option>
        <option value="staff">Equipa</option>
        <option value="viewer">Consulta</option>
      </select>
    </label>
    <p>Conta fictícia preenchida automaticamente. Não use a sua palavra-passe.</p>`);
  doc.querySelector('#mfa-challenge').insertAdjacentHTML('afterbegin',
    '<p>Código de teste · <strong>${code}</strong></p>');
  let access = replace(read('access.js'), 'new URL(location.href)', "new URL('https://teste.invalid/')");
  access = replace(access, 'location.replace(loginUrl)', 'parent.restartLogin()');
  let app = replace(read('app.js'), 'Team_JM_UAT_v3_', 'Team_JM_TESTE_');
  app = replace(app, 'Email aceite pelo serviço de envio.', 'Simulação concluída. Nenhum email foi enviado.');
  app = replace(app, 'envio aceite pelo Gmail. Confirme a receção com o destinatário.',
    'simulação concluída. Nenhum email foi enviado.');
  app = replace(app, 'function bindUi() {', `function bindUi() {
    window.addEventListener('new-test-request', function () {
      if (state.profile && can('managePublicRequests')) {
        refreshData().catch(() => showToast('Volte a entrar para atualizar os pedidos.', true));
      }
    });`);
  return `
    (function (sessionStorage, localStorage) {
      ${access}
    })(parent.testSession, parent.testSession);
    ${app}
    const role = document.getElementById('demo-role');
    function fillLogin() {
      document.getElementById('login-email').value = role.value + '@example.invalid';
      document.getElementById('login-password').value = '${password}';
    }
    role.onchange = fillLogin;
    window.addEventListener('load', fillLogin, { once: true });
  `;
}

export function buildPage(internal) {
  const dom = new JSDOM(read(internal ? 'index.html' : 'public.html'));
  const doc = dom.window.document;
  doc.head.innerHTML = '<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">';
  doc.querySelectorAll('.social-links').forEach(node => node.remove());
  doc.querySelectorAll('img[src]').forEach(node => node.src = logo);
  doc.querySelectorAll('input,textarea,form').forEach(node => node.setAttribute('autocomplete', 'off'));
  const logic = internal ? internalPage(doc) : publicPage(doc);
  const style = doc.createElement('style');
  style.textContent = read('styles.css') + `
    #sample { justify-self: start; margin: -.3rem 0 0; }
    #login-form p, #mfa-challenge p { margin: .5rem 0 1rem; }
    #mfa-challenge strong { color: var(--ink); letter-spacing: .12em; }
  `;
  doc.head.append(style);
  const script = doc.createElement('script');
  script.textContent = [
    `window.supabase = parent.testSDK;
    window.TEAM_JM_UAT_CONFIG = { supabaseUrl: 'https://test.invalid', supabaseAnonKey: 'offline',
      annualFee: 12, startYear: 2026, maxImportRows: 2000 };`,
    read('theme.js').replaceAll('window.localStorage', 'parent.testSession'),
    internal ? read('vendor/xlsx-0.20.3.full.min.js') : '',
    logic
  ].join('\n;\n').replace(/<\/script/gi, '<\\/script');
  doc.body.append(script);
  const html = dom.serialize();
  dom.window.close();
  if (/supabase\.co\b|PT50\s*\d|963\s*069\s*801|teamjm29@|mailto:teamjm|sociosteamjm-hue|<script[^>]+src=/i.test(html)) {
    throw new Error('Unexpected live settings or external scripts in the sandbox');
  }
  return html;
}
