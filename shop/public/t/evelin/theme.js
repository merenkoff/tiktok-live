/* «Evelin Kids» — day or night (track ПШ, the plan's §19).
 *
 * Loaded in the <head> WITHOUT `defer`, before the stylesheets: it puts
 * `ev-night` on <html> before anything is painted, so a page opened in the
 * evening never flashes white. The page itself is one for every buyer and lies
 * in a shared cache — which theme to draw is decided here, on the device.
 *
 * Night is: what the person chose with the moon in the header, if they did;
 * else a device in its dark mode, or the hours between sunset and sunrise by
 * the device's clock. Without this script the page is the day one and the moon
 * stays hidden.
 */
(function () {
  'use strict';

  var KEY = 'evelin:theme';
  var NIGHT = 'ev-night';
  var NIGHT_BAR = '#181E35';
  /* Sunrise and sunset in Ukraine (Kyiv) on the 15th of each month, minutes after midnight in winter time. */
  var RISE = [472, 430, 372, 304, 250, 226, 243, 286, 333, 380, 432, 472];
  var SET = [982, 1034, 1082, 1132, 1178, 1211, 1204, 1159, 1093, 1027, 973, 954];

  var root = document.documentElement;
  var dayBar = null;
  /* Where the device keeps nothing for us (storage blocked), the choice lives as long as this page. */
  var blocked = false;
  var kept = null;

  function chosen() {
    if (!blocked) {
      try {
        var value = window.localStorage.getItem(KEY);
        return value === 'night' || value === 'day' ? value : null;
      } catch (e) {
        blocked = true;
      }
    }
    return kept;
  }

  function choose(value) {
    kept = value;
    try {
      if (value) window.localStorage.setItem(KEY, value);
      else window.localStorage.removeItem(KEY);
    } catch (e) {
      blocked = true;
    }
  }

  function scheme() {
    try {
      return window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
    } catch (e) {
      return null;
    }
  }

  /* The sun is down by the device's own clock. Summer time is the device's too: its clock is then ahead of winter time.
     Ukraine's hours are read on the LOCAL clock, never converted to Kyiv's (ПШ-Д42, «за годинником відвідувача»):
     abroad the evening comes by Ukrainian hours on the person's own clock, and the moon is there for the rest. */
  function dark(now) {
    var year = now.getFullYear();
    var winter = Math.max(new Date(year, 0, 1).getTimezoneOffset(), new Date(year, 6, 1).getTimezoneOffset());
    var minutes = now.getHours() * 60 + now.getMinutes() - (winter - now.getTimezoneOffset());
    var month = now.getMonth();
    return minutes < RISE[month] || minutes >= SET[month];
  }

  function auto() {
    var device = scheme();
    return (device && device.matches) || dark(new Date()) ? 'night' : 'day';
  }

  function theme() {
    return chosen() || auto();
  }

  function draw() {
    var night = theme() === 'night';
    if (night) root.classList.add(NIGHT);
    else root.classList.remove(NIGHT);
    /* The browser's own bar follows the page. */
    var bar = document.querySelector('meta[name="theme-color"]');
    if (bar) {
      if (dayBar === null) dayBar = bar.getAttribute('content');
      bar.setAttribute('content', night ? NIGHT_BAR : dayBar);
    }
    var buttons = document.querySelectorAll('[data-theme-toggle]');
    for (var i = 0; i < buttons.length; i++) {
      buttons[i].hidden = false;
      buttons[i].setAttribute('aria-pressed', night ? 'true' : 'false');
      buttons[i].setAttribute('title', night ? 'Увімкнути денну тему' : 'Увімкнути нічну тему');
    }
  }

  /* A tap is the person's word and stays on the device. A tap that brings back what the hour itself
     would show is no choice at all: it is dropped, and the page follows the evening again. */
  function toggle() {
    var next = theme() === 'night' ? 'day' : 'night';
    choose(next === auto() ? null : next);
    draw();
  }

  draw();

  function ready() {
    var buttons = document.querySelectorAll('[data-theme-toggle]');
    for (var i = 0; i < buttons.length; i++) buttons[i].addEventListener('click', toggle);
    draw();
    /* An open page follows the evening by itself: the clock, the device's own switch, another tab. */
    window.setInterval(draw, 60000);
    var device = scheme();
    if (device && device.addEventListener) device.addEventListener('change', draw);
    else if (device && device.addListener) device.addListener(draw);
    window.addEventListener('storage', function (event) {
      if (!event.key || event.key === KEY) draw();
    });
    /* A page brought back from the browser's memory may have been left in another hour. */
    window.addEventListener('pageshow', draw);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', ready);
  else ready();
})();
