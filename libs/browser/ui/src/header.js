// The Header's behaviour on a page that never hydrates (www, prerendered with csr = false), as one
// small classic script, loaded from the page's <head> as a file, so a CSP of script-src 'self'
// allows it: an app that hydrates runs the same from ThemeSwitch.svelte and needs none of this.
//
// The theme: the stored choice (localStorage 'konjir.theme'), else the system's, set on <html> as
// data-theme before the body paints (brand.css's tokens follow it). The switch is a radio group of
// [data-theme-choice] buttons: click to pick, an arrow key to swap, the checked one the tab stop.
//
// The menu, a <details data-menu>: the stylesheet says in its --menu property whether the screen
// is wide (its links in the header's row, so this keeps it open, as it looks) or narrow (it starts
// closed beneath its button, and this closes it on Escape, a click outside it, focus leaving it,
// or a link in it followed). Crossing between the two opens or closes it.
(function () {
  'use strict';
  var KEY = 'konjir.theme';
  var root = document.documentElement;
  function stored() {
    try { return window.localStorage.getItem(KEY); } catch (e) { return null; }
  }
  function preferred() {
    try { return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark'; } catch (e) { return 'dark'; }
  }
  var theme = stored();
  if (theme !== 'light' && theme !== 'dark') theme = preferred();

  function render() {
    root.setAttribute('data-theme', theme);
    var buttons = document.querySelectorAll('[data-theme-choice]');
    for (var i = 0; i < buttons.length; i++) {
      var on = buttons[i].getAttribute('data-theme-choice') === theme;
      buttons[i].setAttribute('aria-checked', on ? 'true' : 'false');
      buttons[i].tabIndex = on ? 0 : -1;
    }
  }
  function pick(t) {
    theme = t;
    try { window.localStorage.setItem(KEY, t); } catch (e) { /* storage unavailable */ }
    render();
  }
  render();

  document.addEventListener('DOMContentLoaded', function () {
    render();
    var buttons = document.querySelectorAll('[data-theme-choice]');
    for (var i = 0; i < buttons.length; i++) {
      buttons[i].addEventListener('click', function (e) {
        pick(e.currentTarget.getAttribute('data-theme-choice'));
      });
      buttons[i].addEventListener('keydown', function (e) {
        if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].indexOf(e.key) < 0) return;
        e.preventDefault();
        pick(theme === 'light' ? 'dark' : 'light');
        var on = e.currentTarget.parentElement.querySelector('[data-theme-choice][aria-checked="true"]');
        if (on) on.focus();
      });
    }

    var menus = document.querySelectorAll('details[data-menu]');
    if (!menus.length) return;
    var modes = [];
    function narrow(menu) {
      return window.getComputedStyle(menu).getPropertyValue('--menu').trim() === 'narrow';
    }
    function fit() {
      for (var i = 0; i < menus.length; i++) {
        var n = narrow(menus[i]);
        if (n !== modes[i]) {
          modes[i] = n;
          menus[i].open = !n;
        }
      }
    }
    function close(menu, focus) {
      if (!menu.open || !narrow(menu)) return;
      menu.open = false;
      if (focus) menu.querySelector('summary').focus();
    }
    fit();
    var pending = false;
    window.addEventListener('resize', function () {
      if (pending) return;
      pending = true;
      window.requestAnimationFrame(function () {
        pending = false;
        fit();
      });
    });
    document.addEventListener('keydown', function (e) {
      if (e.key !== 'Escape' && e.key !== 'Esc') return;
      for (var i = 0; i < menus.length; i++) {
        if (menus[i].open && narrow(menus[i])) {
          close(menus[i], menus[i].contains(document.activeElement));
          e.preventDefault();
        }
      }
    });
    document.addEventListener('click', function (e) {
      for (var i = 0; i < menus.length; i++) {
        if (!menus[i].contains(e.target)) close(menus[i], false);
        else if (e.target.closest && e.target.closest('.menu-panel a')) close(menus[i], false);
      }
    });
    for (var j = 0; j < menus.length; j++) {
      menus[j].addEventListener('focusout', function (e) {
        var menu = e.currentTarget;
        if (e.relatedTarget && !menu.contains(e.relatedTarget)) close(menu, false);
      });
    }
  });
})();
