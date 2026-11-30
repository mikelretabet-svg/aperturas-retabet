// Preferencias de vista: tema claro/oscuro y tamaño de letra.
// Se carga en <head> para aplicarlas antes de pintar y evitar parpadeos.
// Se guardan en este navegador (localStorage); si no hay acceso, se usan las de por defecto.
(function () {
  'use strict';
  var TAMANOS = [12, 13, 14, 15, 16, 18, 20];   // px de la letra base
  var BASE = 2;                                 // 14 px
  var raiz = document.documentElement;

  function leer(clave) { try { return localStorage.getItem(clave); } catch (e) { return null; } }
  function guardar(clave, v) { try { localStorage.setItem(clave, v); } catch (e) { /* sin almacenamiento: no se recuerda */ } }

  // Tema: el guardado; si no hay, el del sistema operativo
  var tema = leer('aperturas-tema');
  if (tema !== 'claro' && tema !== 'oscuro') {
    tema = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'oscuro' : 'claro';
  }
  var escala = parseInt(leer('aperturas-escala'), 10);
  if (!(escala >= 0 && escala < TAMANOS.length)) escala = BASE;

  function aplicar() {
    raiz.setAttribute('data-tema', tema);
    raiz.style.fontSize = TAMANOS[escala] + 'px';
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', '#001506');
  }
  aplicar();

  window.Preferencias = {
    tema: function () { return tema; },
    porcentaje: function () { return Math.round((TAMANOS[escala] / TAMANOS[BASE]) * 100); },
    alternarTema: function () { tema = tema === 'oscuro' ? 'claro' : 'oscuro'; guardar('aperturas-tema', tema); aplicar(); },
    cambiarEscala: function (paso) {
      escala = Math.max(0, Math.min(TAMANOS.length - 1, escala + paso));
      guardar('aperturas-escala', String(escala)); aplicar();
    },
    restablecerEscala: function () { escala = BASE; guardar('aperturas-escala', String(escala)); aplicar(); }
  };
})();
