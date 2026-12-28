// The product page's own script, beside the storefront's `shop.js`, which keeps
// the choice, the price and the cart. It says what is chosen and its article, shows the photo
// of the chosen colour, gives that photo to the cart, and leads a tap on «Додати
// в кошик» with nothing chosen to the sizes. The page sells without it.
(function () {
  'use strict';
  var pick = document.querySelector('[data-pick]');
  var article = document.querySelector('[data-product]');
  if (!pick || !article) return;
  var said = pick.querySelector('[data-chosen]');
  var articles = document.querySelector('[data-articles]');
  var every = articles && articles.textContent;
  var reel = document.querySelector('.ev-reel');
  var cover = article.getAttribute('data-image') || '';
  function chosen() { return pick.querySelector('input[name="variant"]:checked'); }

  function tell() {
    var input = chosen();
    if (!input) return;
    var label = (input.getAttribute('data-label') || '').replace(/ [\/·] /g, ', ');
    if (said) said.textContent = label ? 'Обрано: ' + label + ' · ' : '';
    // The chosen size's own article: what the buyer names to the shop.
    if (articles) articles.textContent = input.getAttribute('data-article') || every;
    var group = input.closest('fieldset');
    // A colour with no photo of its own goes to the cart under the cover.
    article.setAttribute('data-image', (group && group.getAttribute('data-thumb')) || cover);
  }
  pick.addEventListener('change', function (event) {
    tell();
    var group = event.target.closest('fieldset');
    var shot = group && document.getElementById(group.getAttribute('data-shot') || '');
    // The reel alone moves: the page stays where the finger is.
    if (reel && shot) reel.scrollLeft = shot.offsetLeft - reel.firstElementChild.offsetLeft;
  });
  pick.addEventListener('submit', function () {
    var first = chosen() ? null : pick.querySelector('input[name="variant"]:enabled');
    if (!first) return;
    first.focus({ preventScroll: true });
    // The bar with the button lies over the bottom of a phone's screen: a focused size may be under it.
    first.closest('fieldset').scrollIntoView({ block: 'center' });
  });
  tell();
  // The browser puts a choice back after the scripts have run.
  window.addEventListener('pageshow', tell);
})();
