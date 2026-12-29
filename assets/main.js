(function () {
  var toggle = document.querySelector('.nav-toggle');
  var nav = document.querySelector('.site-nav');
  function setMenu(open) {
    var labels = {es:['Abrir menú','Cerrar menú'],ca:['Obre el menú','Tanca el menú'],en:['Open menu','Close menu']};
    var lang = document.documentElement.lang.split('-')[0];
    nav.classList.toggle('open',open);
    toggle.setAttribute('aria-expanded',String(open));
    toggle.setAttribute('aria-label',(labels[lang] || labels.es)[Number(open)]);
  }
  document.querySelectorAll('details.lang-dd').forEach(function (details) {
    var summary = details.querySelector('summary');
    var menu = details.querySelector('.lang-menu');
    if (!summary || !menu) return;
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'lang-btn';
    btn.setAttribute('aria-label', summary.textContent.trim() + ' · ' + (summary.getAttribute('aria-label') || 'Idioma'));
    btn.setAttribute('aria-expanded', 'false');
    btn.innerHTML = summary.innerHTML;
    var wrap = document.createElement('div');
    wrap.className = 'lang-dd';
    // Suggest the browser language without overriding a visitor's chosen URL.
    var preferred = (navigator.language || '').split('-')[0];
    var match = Array.from(menu.querySelectorAll('a')).find(function (link) {
      return link.hreflang.split('-')[0] === preferred;
    });
    if (match && preferred !== document.documentElement.lang.split('-')[0]) {
      menu.prepend(match);
    }
    wrap.appendChild(btn);
    wrap.appendChild(menu);
    details.replaceWith(wrap);
    btn.addEventListener('click', function (event) {
      event.stopPropagation();
      var open = wrap.classList.toggle('open');
      btn.setAttribute('aria-expanded', open ? 'true' : 'false');
      if (open && nav && toggle) setMenu(false);
    });
  });
  function closeLanguages() {
    document.querySelectorAll('.lang-dd.open').forEach(function (box) {
      box.classList.remove('open');
      box.querySelector('.lang-btn').setAttribute('aria-expanded', 'false');
    });
  }
  if (toggle && nav) {
    toggle.addEventListener('click', function () {
      setMenu(!nav.classList.contains('open'));
      closeLanguages();
    });
    window.matchMedia('(min-width: 960px)').addEventListener('change', function () {
      setMenu(false);
      closeLanguages();
    });
  }
  function dismissOutside(event) {
    if (nav && toggle && !toggle.contains(event.target) && !nav.contains(event.target)) setMenu(false);
    if (!event.target.closest('.lang-dd')) closeLanguages();
  }
  document.addEventListener('click', dismissOutside);
  document.addEventListener('focusin', dismissOutside);

  document.addEventListener('keydown', function (event) {
    if (event.key !== 'Escape') return;
    var trigger = document.querySelector('.lang-dd.open .lang-btn, .nav-toggle[aria-expanded="true"]');
    if (trigger) {
      trigger.click();
      trigger.focus();
    }
  });

  // Visitas y clics en Llamar / WhatsApp. El script solo mide si Analytics está activado en Vercel.
  window.va = window.va || function () { (window.vaq = window.vaq || []).push(arguments); };

  document.addEventListener('click', function (event) {
    var link = event.target.closest('a');
    if (!link) return;
    var href = link.getAttribute('href') || '';
    var name = href.indexOf('tel:') === 0 ? 'call_click' : (href.indexOf('wa.me') !== -1 ? 'whatsapp_click' : '');
    if (!name) return;
    window.va('event', {
      name: name,
      data: { path: location.pathname, placement: link.closest(".sticky-call") ? "mobile" : link.closest("header") ? "header" : link.closest("footer") ? "footer" : "content" }
    });
  });
})();


;(async function () {
  if (!document.documentElement.lang.startsWith('es')) return
  var actions = document.querySelectorAll('.hero-actions')
  if (!actions.length) return
  try {
    var response = await fetch('/api/dispatch/health', { cache: 'no-store', signal: AbortSignal.timeout(2500) })
    if (!response.ok || !(response.headers.get('content-type') || '').includes('application/json')) return
    var data = await response.json()
    if (data.ready !== true || !Number.isInteger(data.available) || data.available < 1) return
    actions.forEach(function (container) {
      var link = document.createElement('a')
      link.className = 'btn btn-cta btn-lg dispatch-cta'
      link.href = '/solicitar'
      link.textContent = 'Solicitar asistencia online'
      link.addEventListener('click', function () {
        if (typeof window.va === 'function') window.va('event', { name: 'dispatch_request_click', data: { path: location.pathname } })
      })
      container.prepend(link)
    })
  } catch {
    return
  }
})();
