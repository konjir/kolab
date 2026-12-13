// @ts-nocheck: a classic browser script, served as a file as it was written for deploy/site; not a module.
// Kolab's page's demo of a mark (deploy/site/site.js's second part, unchanged), loaded only by a
// page that holds one ([data-demo]), as a file: the page never hydrates, so this is its only script
// besides the header's (@konjir/browser-ui/header.js).
//
// A page's demo, bound by data- attributes, since the CSP allows no inline script or handler.
// [data-demo="<state>"] holds it, written in that state; each [data-demo-when="<state> …"] in it
// shows only in those states; each [data-demo-go="<state>"] button moves to that state. The page
// hides everything that needs this script (its buttons), so it reads whole without it.
// A move shows the new state, and its live region says what happened; focus goes to the first
// button the new state shows, so a keyboard carries on where it was. The box keeps the height of
// its tallest state, so the page doesn't jump on a move.
(function () {
  'use strict';
  function visible(el, box) {
    for (var n = el; n && n !== box; n = n.parentElement) if (n.hidden) return false;
    return true;
  }
  function start(box) {
    var parts = box.querySelectorAll('[data-demo-when]');
    var buttons = box.querySelectorAll('[data-demo-go]');
    function show(state, focus) {
      for (var i = 0; i < parts.length; i++) {
        parts[i].hidden = (' ' + parts[i].getAttribute('data-demo-when') + ' ').indexOf(' ' + state + ' ') < 0;
      }
      if (!focus) return;
      for (var j = 0; j < buttons.length; j++) {
        if (visible(buttons[j], box)) { buttons[j].focus(); return; }
      }
    }
    var states = [box.getAttribute('data-demo')];
    var current = states[0];
    for (var k = 0; k < buttons.length; k++) {
      var to = buttons[k].getAttribute('data-demo-go');
      if (states.indexOf(to) < 0) states.push(to);
      buttons[k].addEventListener('click', function (e) {
        current = e.currentTarget.getAttribute('data-demo-go');
        show(current, true);
      });
    }
    // Every state is laid out in turn, in one task, so nothing paints or is announced but the last.
    function hold() {
      box.style.minHeight = '';
      var tallest = 0;
      for (var m = 0; m < states.length; m++) {
        show(states[m], false);
        tallest = Math.max(tallest, box.getBoundingClientRect().height);
      }
      show(current, false);
      box.style.minHeight = Math.ceil(tallest) + 'px';
    }
    hold();
    return hold;
  }
  document.addEventListener('DOMContentLoaded', function () {
    var boxes = document.querySelectorAll('[data-demo]');
    var holds = [];
    for (var i = 0; i < boxes.length; i++) holds.push(start(boxes[i]));
    var pending = false;
    function again() {
      if (pending) return;
      pending = true;
      window.requestAnimationFrame(function () {
        pending = false;
        for (var j = 0; j < holds.length; j++) holds[j]();
      });
    }
    // Measured again once the fonts are in, since they change how the text wraps, and on a resize.
    window.addEventListener('resize', again);
    window.addEventListener('load', again);
    try { document.fonts.ready.then(again); } catch (e) { /* no font loading API */ }
  });
})();
