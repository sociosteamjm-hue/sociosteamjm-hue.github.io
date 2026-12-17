// Only hand a session to the dashboard after checking the profile and, for admins, MFA.
window.TeamJMAccess = (function () {
  'use strict';

  var IDLE_MS = 15 * 60 * 1000;
  var sessionKey = 'team-jm-internal-v1';
  var timeKey = sessionKey + '-activity';

  function get(id) { return document.getElementById(id); }

  async function start(sdk, config, setScreen, onReady) {
    var url = new URL(location.href);
    var code = url.searchParams.get('code');
    var recovery = url.searchParams.has('code') || url.searchParams.has('error') ||
      /(?:^#|&)(?:error|access_token|type=recovery)/.test(url.hash);
    var loginUrl = new URL('index.html', url).href;
    if (recovery) history.replaceState(null, '', loginUrl);

    // Keep incomplete sign-ins and recovery tokens in memory. Only the PKCE
    // verifier needs to be available to a link opened in another browser tab.
    var lastActivity = Number(sessionStorage.getItem(timeKey)) || 0;
    var sessionAge = Date.now() - lastActivity;
    var pendingToken = !recovery && sessionAge >= 0 && sessionAge < IDLE_MS
      ? sessionStorage.getItem(sessionKey) : null;
    var active = false;
    var ending = false;
    var timer;
    var profile;
    var enrollment;
    var temporary = new Map();
    var storage = {
      getItem: function (key) {
        if (key.endsWith('-code-verifier')) return localStorage.getItem(key);
        return key === sessionKey ? pendingToken : temporary.get(key) || null;
      },
      setItem: function (key, value) {
        if (key.endsWith('-code-verifier')) return localStorage.setItem(key, value);
        if (key !== sessionKey) return temporary.set(key, value);
        pendingToken = value;
        if (active && !ending) sessionStorage.setItem(sessionKey, value);
      },
      removeItem: function (key) {
        if (key.endsWith('-code-verifier')) return localStorage.removeItem(key);
        if (key !== sessionKey) return temporary.delete(key);
        pendingToken = null;
        sessionStorage.removeItem(sessionKey);
      }
    };
    sessionStorage.removeItem(sessionKey);
    var client = sdk.createClient(config.supabaseUrl, config.supabaseAnonKey, {
      auth: {
        flowType: 'pkce', storageKey: sessionKey, storage: storage,
        persistSession: true, autoRefreshToken: true, detectSessionInUrl: false
      }
    });
    var auth = client.auth;

    function message(error, status) {
      get('login-error').textContent = error || '';
      get('login-status').textContent = status || '';
    }

    function panel(name, title, focusId) {
      message();
      ['login', 'recovery', 'mfa', 'new-password'].forEach(function (item) {
        get(item + '-form').hidden = item !== name;
      });
      get('auth-back').hidden = name === 'login';
      get('login-title').textContent = title;
      setScreen('login-screen');
      if (focusId) get(focusId).focus();
    }

    function hidePassword() {
      get('login-password').type = 'password';
      get('show-password').setAttribute('aria-pressed', 'false');
    }

    function showLogin() {
      get('login-password').value = '';
      hidePassword();
      panel('login', 'Iniciar sessão');
    }

    function finish(reason) {
      if (ending) return;
      ending = true;
      clearTimeout(timer);
      sessionStorage.removeItem(sessionKey);
      sessionStorage.removeItem(timeKey);
      if (reason) sessionStorage.setItem(sessionKey + '-notice', reason);
      var cancelEnrollment = enrollment && get('mfa-form').getAttribute('aria-busy') !== 'true';
      // Remove records, dialogs, print previews and secrets immediately, even offline.
      document.body.replaceChildren(get('loading-screen'));
      get('loading-screen').hidden = false;
      get('loading-screen').removeAttribute('aria-hidden');
      get('loading-screen').querySelector('h1').textContent = 'A terminar sessão';
      get('loading-screen').querySelector('p').textContent = '';
      var redirect = function () { location.replace(loginUrl); };
      var fallback = setTimeout(redirect, 2500);
      var signOut = async function () {
        if (cancelEnrollment) {
          // Only cancel this screen's unconfirmed setup.
          await auth.mfa.unenroll({ factorId: enrollment }).catch(function () {});
        }
        await auth.signOut({ scope: reason === 'changed' ? 'global' : 'local' });
      };
      signOut().catch(function () {}).finally(function () {
        clearTimeout(fallback);
        redirect();
      });
    }

    function checkIdle(event) {
      if (!timer || ending) return;
      var now = Date.now();
      if (now - lastActivity >= IDLE_MS || now < lastActivity) {
        if (event) event.stopImmediatePropagation();
        finish('idle');
        return;
      }
      if (event && event.isTrusted && event.type !== 'visibilitychange' && event.type !== 'pageshow') {
        lastActivity = now;
        if (active) sessionStorage.setItem(timeKey, String(now));
      }
      clearTimeout(timer);
      timer = setTimeout(checkIdle, IDLE_MS - (now - lastActivity));
    }

    function watchIdle() {
      if (timer) return;
      timer = setTimeout(checkIdle, Math.max(0, lastActivity + IDLE_MS - Date.now()));
      ['pointerdown', 'keydown', 'wheel', 'touchstart', 'input', 'click', 'visibilitychange', 'pageshow']
        .forEach(function (event) { window.addEventListener(event, checkIdle, { capture: true, passive: true }); });
    }

    function action(id, handler, fallback) {
      var control = get(id);
      control.addEventListener(control.tagName === 'FORM' ? 'submit' : 'click', async function (event) {
        event.preventDefault();
        if (ending || control.getAttribute('aria-busy') === 'true') return;
        var buttons = Array.from(get('login-screen').querySelectorAll('button'));
        buttons.forEach(function (button) { button.disabled = true; });
        control.setAttribute('aria-busy', 'true');
        message();
        try {
          await handler();
        } catch (error) {
          if (!ending) message(fallback);
        } finally {
          control.removeAttribute('aria-busy');
          buttons.forEach(function (button) { button.disabled = false; });
        }
      });
    }

    async function proceed(session) {
      if (ending) return;
      if (recovery) {
        panel('new-password', 'Nova palavra-passe', 'new-password');
        return;
      }
      active = true;
      sessionStorage.setItem(timeKey, String(lastActivity));
      if (pendingToken) sessionStorage.setItem(sessionKey, pendingToken);
      setScreen('loading-screen');
      await onReady(client, session, profile);
    }

    async function authorize(session, restored) {
      if (!restored) lastActivity = Date.now();
      watchIdle();
      try {
        var result = await client.from('app_users').select('user_id, role, display_name')
          .eq('user_id', session.user.id).maybeSingle();
        profile = result.data;
        if (result.error || !profile || profile.user_id !== session.user.id ||
            !['admin', 'staff', 'viewer'].includes(profile.role)) {
          return finish('profile');
        }
        if (profile.role === 'admin' || recovery) {
          var assurance = await auth.mfa.getAuthenticatorAssuranceLevel(session.access_token);
          if (assurance.error || !assurance.data) throw new Error();
          if (assurance.data.currentLevel !== 'aal2' &&
              (profile.role === 'admin' || assurance.data.nextLevel === 'aal2')) {
            var factors = await auth.mfa.listFactors();
            if (factors.error || !factors.data) throw new Error();
            var choices = factors.data.totp;
            if (!choices.length && assurance.data.nextLevel === 'aal2') return finish('factor');
            get('mfa-factor').replaceChildren();
            choices.forEach(function (factor, i) {
              get('mfa-factor').add(new Option(factor.friendly_name || 'Aplicação ' + (i + 1), factor.id));
            });
            get('mfa-factor-field').hidden = choices.length < 2;
            get('mfa-setup').hidden = choices.length > 0;
            get('mfa-challenge').hidden = choices.length === 0;
            panel('mfa', 'Verificação em dois passos', choices.length ? 'mfa-code' : null);
            return;
          }
        }
        await proceed(session);
      } catch (error) {
        finish('profile');
      }
    }

    get('show-password').addEventListener('click', function () {
      if (get('login-password').type === 'text') return hidePassword();
      get('login-password').type = 'text';
      get('show-password').setAttribute('aria-pressed', 'true');
    });
    get('forgot-password').addEventListener('click', function () {
      get('recovery-email').value = get('login-email').value;
      get('login-password').value = '';
      hidePassword();
      panel('recovery', 'Recuperar acesso', 'recovery-email');
    });
    get('auth-back').addEventListener('click', function () {
      if (timer || recovery) return finish();
      showLogin();
      get('login-email').focus();
    });
    get('logout-button').addEventListener('click', function () { finish(); });

    action('login-form', async function () {
      var result = await auth.signInWithPassword({
        email: get('login-email').value.trim(), password: get('login-password').value
      });
      hidePassword();
      if (result.error || !result.data.session) {
        message(result.error && result.error.code === 'invalid_credentials'
          ? 'Email ou palavra-passe incorretos.' : 'Não foi possível iniciar sessão. Tente novamente.');
        return;
      }
      get('login-password').value = '';
      await authorize(result.data.session);
    }, 'Não foi possível iniciar sessão. Verifique a ligação.');

    action('recovery-form', async function () {
      var result = await auth.resetPasswordForEmail(get('recovery-email').value.trim(), { redirectTo: loginUrl });
      if (result.error && result.error.code !== 'user_not_found') throw result.error;
      get('recovery-form').hidden = true;
      message('', 'Se a conta existir, receberá um link por email. Abra-o neste navegador.');
    }, 'Não foi possível enviar o link. Aguarde alguns minutos e tente novamente.');

    action('new-password-form', async function () {
      var password = get('new-password').value;
      if (password !== get('confirm-password').value) return message('As palavras-passe não coincidem.');
      var result = await auth.updateUser({ password: password });
      if (result.error) throw result.error;
      finish('changed');
    }, 'Não foi possível alterar a palavra-passe. Use uma palavra-passe diferente ou peça um novo link.');

    action('mfa-enroll', async function () {
      var result = await auth.mfa.enroll({ factorType: 'totp', issuer: 'Team JM' });
      if (result.error || !result.data.totp) throw new Error();
      enrollment = result.data.id;
      // The SDK returns an SVG data URL. Escape raw SVG colours and fragment markers.
      var qr = result.data.totp.qr_code;
      var svg = qr.slice(qr.indexOf(',') + 1);
      get('mfa-image').src = svg.trim().startsWith('<') ? 'data:image/svg+xml,' + encodeURIComponent(svg) : qr;
      get('mfa-secret').textContent = result.data.totp.secret;
      get('mfa-enroll').hidden = true;
      get('mfa-qr').hidden = get('mfa-challenge').hidden = false;
      get('mfa-code').focus();
    }, 'Não foi possível configurar o autenticador. Tente novamente ou contacte a equipa.');

    action('mfa-form', async function () {
      var factorId = enrollment || get('mfa-factor').value;
      var otp = get('mfa-code').value;
      get('mfa-code').value = '';
      if (!factorId || !/^[0-9]{6}$/.test(otp)) throw new Error();
      var verified = await auth.mfa.challengeAndVerify({ factorId: factorId, code: otp });
      if (verified.error) throw verified.error;
      enrollment = null;
      get('mfa-image').removeAttribute('src');
      get('mfa-secret').textContent = '';
      var refreshed = await auth.getSession();
      var session = refreshed.data.session;
      if (refreshed.error || !session || session.user.id !== profile.user_id) return finish('profile');
      var level = await auth.mfa.getAuthenticatorAssuranceLevel(session.access_token);
      if (level.error || !level.data || level.data.currentLevel !== 'aal2') return finish('profile');
      await proceed(session);
    }, 'Não foi possível confirmar o código. Introduza um novo código da aplicação.');

    auth.onAuthStateChange(function (event) {
      if (event === 'SIGNED_OUT' && timer && !ending) setTimeout(function () { finish('expired'); }, 0);
    });
    if (recovery) {
      if (!code) return finish('link');
      var exchange = await auth.exchangeCodeForSession(code);
      if (exchange.error || !exchange.data.session || exchange.data.redirectType !== 'recovery') return finish('link');
      return authorize(exchange.data.session);
    }
    var current = await auth.getSession();
    if (current.data.session) return authorize(current.data.session, true);
    showLogin();
    var notice = sessionStorage.getItem(sessionKey + '-notice');
    sessionStorage.removeItem(sessionKey + '-notice');
    var notices = {
      idle: 'A sessão terminou após 15 minutos de inatividade.',
      expired: 'A sessão expirou. Inicie sessão novamente.',
      link: 'Link inválido ou expirado. Peça outro link e abra-o no mesmo navegador.',
      profile: 'Não foi possível validar o acesso. Verifique a ligação ou contacte a equipa.',
      factor: 'A conta não tem um autenticador compatível. Contacte a equipa.'
    };
    if (notice === 'changed') message('', 'Palavra-passe alterada. Inicie sessão novamente.');
    else if (notice) message(notices[notice]);
  }

  return { start: start };
}());
