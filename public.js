(function () {
  'use strict';

  var state = {
    client: null,
    config: null,
    pending: false,
    donationReceipt: false
  };

  function byId(id) {
    return document.getElementById(id);
  }

  function valueOf(id) {
    var element = byId(id);
    return element ? String(element.value || '').trim() : '';
  }

  function setHidden(element, hidden) {
    if (!element) return;
    element.hidden = Boolean(hidden);
    element.setAttribute('aria-hidden', hidden ? 'true' : 'false');
  }

  function setMessage(message, isError) {
    var output = byId('public-form-message');
    if (!output) return;
    output.textContent = message || '';
    output.classList.toggle('form-message--error', Boolean(isError));
    output.setAttribute('role', isError ? 'alert' : 'status');
  }

  function explainError(error) {
    var message = error && error.message ? String(error.message) : '';
    var lower = message.toLowerCase();
    if (lower.indexOf('failed to fetch') >= 0 || lower.indexOf('network') >= 0) {
      return 'Não foi possível contactar o serviço. Confirme a ligação e tente novamente.';
    }
    if (message && message.length <= 240) return message;
    return 'Não foi possível enviar o pedido. Confirme os dados e tente novamente.';
  }

  function setPending(pending) {
    state.pending = pending;
    var form = byId('public-request-form');
    var button = byId('public-submit-button');
    if (form) {
      form.setAttribute('aria-busy', pending ? 'true' : 'false');
      Array.prototype.slice.call(form.querySelectorAll('input, select, textarea, button'))
        .forEach(function (control) { control.disabled = pending; });
    }
    if (button && pending) button.textContent = 'A enviar…';
    if (!pending) updateRequestType();
  }

  function populateYears() {
    var select = byId('public-quota-year');
    if (!select || !state.config) return;
    var currentYear = new Date().getFullYear();
    var finalYear = Math.max(currentYear + 1, state.config.startYear + 4);
    select.replaceChildren();
    for (var year = state.config.startYear; year <= finalYear; year += 1) {
      var option = document.createElement('option');
      option.value = String(year);
      option.textContent = String(year);
      if (year === currentYear) option.selected = true;
      select.appendChild(option);
    }
  }

  var requests = {
    membership: {
      action: 'Pedir adesão',
      first: 'Escolha como pagar a primeira quota anual.',
      next: 'A equipa vai verificar os dados e o pagamento. Se a adesão for aprovada, a quota fica registada no ano do pagamento.'
    },
    quota: {
      action: 'Comunicar pagamento',
      first: 'Indique o seu número de sócio e o ano da quota.',
      next: 'A equipa vai conferir o pagamento antes de marcar a quota como paga.'
    },
    donation: {
      action: 'Comunicar donativo',
      first: 'Indique o valor do donativo e o método de pagamento.',
      next: 'Obrigado pelo apoio. A equipa vai conferir o valor recebido e os dados do donativo.'
    }
  };

  function updateRequestType() {
    var type = valueOf('public-request-type');
    var method = byId('public-payment-method');
    var membership = type === 'membership';
    var donation = type === 'donation';
    var quota = type === 'quota';
    var cashOption = byId('public-cash-option');
    if (!membership && method.value === 'Dinheiro') method.value = 'Transferência bancária';
    cashOption.disabled = cashOption.hidden = !membership;
    var cash = method.value === 'Dinheiro';
    var transfer = method.value === 'Transferência bancária';

    setHidden(byId('public-annual-fee'), donation);
    setHidden(byId('public-donation-field'), !donation);
    byId('public-amount').disabled = !donation;
    byId('public-amount').required = donation;
    if (!donation) byId('public-amount').value = '';

    function showField(id, visible) {
      setHidden(byId(id + '-field'), !visible);
      byId(id).disabled = !visible;
      byId(id).required = visible;
      if (!visible && id !== 'public-quota-year') byId(id).value = '';
    }
    showField('public-member-number', quota);
    showField('public-quota-year', quota);
    showField('public-name', !quota);
    showField('public-address', membership || (donation && state.donationReceipt));
    byId('public-email-field').classList.toggle('field-wide', quota);
    byId('public-email-label').textContent = quota ? 'Email associado ao número de sócio' : 'Email';
    byId('public-name-label').textContent = donation ? 'Nome completo ou entidade' : 'Nome completo';
    byId('public-address-label').textContent = donation ? 'Morada completa para o recibo' : 'Morada completa';
    var receipt = byId('public-donation-receipt');
    setHidden(receipt, !donation);
    receipt.setAttribute('aria-expanded', String(state.donationReceipt));
    receipt.textContent = state.donationReceipt ? 'Cancelar pedido de recibo' : 'Pedir recibo';
    setHidden(byId('public-transfer'), !transfer);
    setHidden(byId('public-mbway'), cash || transfer);
    setHidden(byId('public-cash-note'), !cash);
    setHidden(byId('public-payment-fields'), cash);
    ['public-payment-date', 'public-payment-reference'].forEach(function (id) {
      byId(id).disabled = cash;
      byId(id).required = !cash;
    });
    byId('public-payment-reference').placeholder = transfer ? 'Ex.: nome na transferência' : 'Ex.: número de telemóvel';
    byId('public-step-first').textContent = requests[type].first;
    byId('public-step-next').textContent = cash
      ? 'Envie o pedido e entregue o dinheiro à equipa.'
      : 'Faça o pagamento antes de enviar o pedido. Se já pagou, indique os dados desse pagamento.';
    byId('copy-status').textContent = '';
    byId('public-submit-button').textContent = requests[type].action;
  }

  async function copyIban() {
    var iban = byId('public-iban');
    var status = byId('copy-status');
    try {
      await navigator.clipboard.writeText(iban.textContent.replace(/\s/g, ''));
      status.textContent = 'IBAN copiado.';
    } catch (error) {
      var selection = window.getSelection();
      if (selection) selection.selectAllChildren(iban);
      status.textContent = 'Copie o IBAN selecionado manualmente.';
    }
  }

  function requestPayload() {
    var type = valueOf('public-request-type');
    var payload = {
      request_type: type,
      email: valueOf('public-email'),
      consent: Boolean(byId('public-consent') && byId('public-consent').checked),
      website: valueOf('public-website')
    };

    if (type === 'quota') {
      payload.member_number = valueOf('public-member-number');
      payload.quota_year = valueOf('public-quota-year');
    } else {
      payload.name = valueOf('public-name');
      if (type === 'membership' || state.donationReceipt) payload.address = valueOf('public-address');
    }
    payload.amount = type === 'donation' ? valueOf('public-amount') : state.config.annualFee.toFixed(2);
    payload.payment_method = valueOf('public-payment-method');
    var cash = payload.payment_method === 'Dinheiro';
    payload.payment_date = cash ? null : valueOf('public-payment-date');
    payload.payment_reference = cash ? null : valueOf('public-payment-reference');
    return payload;
  }

  async function submitRequest(event) {
    event.preventDefault();
    if (state.pending || !state.client) return;
    var form = byId('public-request-form');
    if (form && !form.reportValidity()) return;

    setMessage('', false);
    var payload = requestPayload();
    setPending(true);
    try {
      var result = await state.client.functions.invoke('submit-public-request', {
        body: { payload: payload }
      });
      if (result.error) {
        var failure = result.error.context;
        if (failure && typeof failure.json === 'function') {
          var details = await failure.json().catch(function () { return {}; });
          if (details.error) throw new Error(details.error);
        }
        throw result.error;
      }
      var response = result.data || {};
      if (!response.request_number) throw new Error('O serviço não devolveu a referência do pedido.');

      byId('public-next-step').textContent = payload.payment_method === 'Dinheiro'
        ? 'Entregue a quota à equipa da Team JM. A adesão será analisada após a confirmação da entrega.'
        : requests[payload.request_type].next;
      setHidden(byId('public-steps'), true);
      byId('public-request-reference').textContent = 'PED-' + response.request_number;
      byId('public-email-status').textContent = response.email_status === 'sent'
        ? 'Enviámos um email de confirmação com os dados de pagamento. Verifique também a pasta de spam.'
        : response.email_status === 'failed'
          ? 'O pedido foi guardado, mas não foi possível confirmar o envio do email. Guarde esta referência e contacte a equipa pelo 963 069 801 se precisar de ajuda. Não volte a submeter o pedido.'
          : '';
      setHidden(form, true);
      setHidden(byId('public-success'), false);
      byId('public-success').focus();
    } catch (error) {
      setMessage(explainError(error), true);
    } finally {
      setPending(false);
    }
  }

  function resetForm() {
    var form = byId('public-request-form');
    if (form) form.reset();
    state.donationReceipt = false;
    setHidden(byId('public-steps'), false);
    var today = new Date().toISOString().slice(0, 10);
    var paymentDate = byId('public-payment-date');
    if (paymentDate) {
      paymentDate.value = today;
      paymentDate.max = today;
    }
    populateYears();
    updateRequestType();
    setMessage('', false);
    setHidden(byId('public-success'), true);
    setHidden(form, false);
  }

  function boot() {
    var sdk = window.supabase || window.Supabase;
    var config = window.TEAM_JM_UAT_CONFIG;
    var button = byId('public-submit-button');
    try {
      if (!sdk || typeof sdk.createClient !== 'function') {
        throw new Error('A biblioteca de ligação não foi carregada.');
      }
      if (!config || !config.supabaseUrl || !config.supabaseAnonKey) {
        throw new Error('A página ainda não está configurada.');
      }
      state.config = {
        annualFee: Number(config.annualFee),
        startYear: Number(config.startYear),
        supabaseUrl: String(config.supabaseUrl),
        supabaseAnonKey: String(config.supabaseAnonKey)
      };
      if (!Number.isFinite(state.config.annualFee) || state.config.annualFee <= 0) {
        throw new Error('O valor da quota não está configurado corretamente.');
      }
      if (!Number.isInteger(state.config.startYear)) {
        throw new Error('O ano inicial não está configurado corretamente.');
      }
      state.client = sdk.createClient(
        state.config.supabaseUrl,
        state.config.supabaseAnonKey,
        { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } }
      );
      byId('public-fee-value').textContent = state.config.annualFee.toLocaleString('pt-PT', {
        style: 'currency', currency: 'EUR'
      });
      resetForm();
      button.disabled = false;
    } catch (error) {
      if (button) button.disabled = true;
      setMessage(explainError(error), true);
    }
  }

  document.addEventListener('DOMContentLoaded', function () {
    var steps = byId('public-steps');
    if (steps && window.matchMedia && window.matchMedia('(max-width: 860px)').matches) steps.open = false;
    byId('copy-iban').addEventListener('click', copyIban);
    byId('public-payment-method').addEventListener('change', updateRequestType);
    byId('public-request-type').addEventListener('change', function () {
      state.donationReceipt = false;
      updateRequestType();
    });
    byId('public-donation-receipt').addEventListener('click', function () {
      state.donationReceipt = !state.donationReceipt;
      updateRequestType();
      if (state.donationReceipt) byId('public-address').focus();
    });
    byId('public-request-form').addEventListener('submit', submitRequest);
    byId('public-new-request').addEventListener('click', function () {
      resetForm();
      byId('public-request-type').focus();
    });
    boot();
  }, { once: true });
}());
