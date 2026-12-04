/*
 * Copyright 2026 Adobe. All rights reserved.
 * This file is licensed to you under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License. You may obtain a copy
 * of the License at http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software distributed under
 * the License is distributed on an "AS IS" BASIS, WITHOUT WARRANTIES OR REPRESENTATIONS
 * OF ANY KIND, either express or implied. See the License for the specific language
 * governing permissions and limitations under the License.
 */
/* global document, window */
(() => {
  const $ = (selector) => document.querySelector(selector);
  const slides = [...document.querySelectorAll('.slide')];
  const select = $('#slide-select');
  const notes = $('#presenter-notes');
  let overview = false;
  let index = 0;
  let overviewOrigin;
  slides.forEach((slide, position) => {
    const option = document.createElement('option');
    option.value = position;
    option.textContent = `${position + 1}. ${slide.dataset.title}`;
    select.append(option);
  });
  function render({ focus = false } = {}) {
    slides.forEach((slide, position) => {
      // eslint-disable-next-line no-param-reassign
      slide.hidden = !overview && position !== index;
      if (overview) {
        slide.setAttribute('tabindex', '0');
        slide.setAttribute('aria-label', `Open slide ${position + 1}: ${slide.dataset.title}`);
      } else {
        slide.removeAttribute('tabindex');
        slide.removeAttribute('aria-label');
      }
    });
    document.body.classList.toggle('overview', overview);
    $('#overview-toggle').setAttribute('aria-pressed', String(overview));
    $('#counter').textContent = `${index + 1} / ${slides.length}`;
    $('#progress').style.transform = `scaleX(${(index + 1) / slides.length})`;
    $('#previous').disabled = index === 0;
    $('#next').disabled = index === slides.length - 1;
    select.value = index;
    notes.textContent = slides[index].querySelector('.speaker-notes').textContent;
    document.title = `AEM Studio | ${slides[index].dataset.title}`;
    if (focus) {
      $('#slides').focus({ preventScroll: true });
    }
  }
  function show(position, { focus = false } = {}) {
    index = Math.max(0, Math.min(slides.length - 1, position));
    window.history.replaceState(null, '', `#${index + 1}`);
    render({ focus });
    window.scrollTo(0, 0);
  }
  function toggleOverview() {
    overview = !overview;
    if (overview) {
      overviewOrigin = document.activeElement;
    }
    render();
    if (overview) {
      slides[index].focus();
    } else {
      overviewOrigin?.focus();
    }
  }
  function toggleNotes() {
    notes.hidden = !notes.hidden;
    $('#notes-toggle').setAttribute('aria-pressed', String(!notes.hidden));
    document.body.classList.toggle('notes-open', !notes.hidden);
  }
  async function fullscreen() {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await document.documentElement.requestFullscreen();
      }
    } catch {
      notes.textContent = 'Fullscreen is unavailable here. Use your browser fullscreen command.';
      notes.hidden = false;
      $('#notes-toggle').setAttribute('aria-pressed', 'true');
    }
  }
  $('#previous').addEventListener('click', () => show(index - 1));
  $('#next').addEventListener('click', () => show(index + 1));
  select.addEventListener('change', () => show(Number(select.value)));
  $('#overview-toggle').addEventListener('click', toggleOverview);
  $('#notes-toggle').addEventListener('click', toggleNotes);
  let printOverview = false;
  window.addEventListener('beforeprint', () => {
    printOverview = overview;
    overview = false;
    render();
  });
  window.addEventListener('afterprint', () => {
    overview = printOverview;
    render();
  });
  window.addEventListener('hashchange', () => {
    const position = Number(window.location.hash.slice(1));
    show(Number.isInteger(position) && position > 0 ? position - 1 : 0);
  });
  slides.forEach((slide, position) => {
    const choose = (event) => {
      if (overview && !event.target.closest('button, a, input, select, form')) {
        overview = false;
        show(position, { focus: true });
      }
    };
    slide.addEventListener('click', choose);
    slide.addEventListener('keydown', (event) => {
      if (overview && ['Enter', ' '].includes(event.key)) {
        event.preventDefault();
        choose(event);
      }
    });
  });
  document.addEventListener('keydown', (event) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.defaultPrevented
      || event.target.closest('input, select, textarea, [contenteditable="true"]')) {
      return;
    }
    const key = event.key.toLowerCase();
    if (event.target.closest('button, a') && [' ', 'enter'].includes(key)) {
      return;
    }
    if (['arrowright', 'pagedown', ' ', 'arrowleft', 'pageup', 'home', 'end'].includes(key) && !overview) {
      event.preventDefault();
      if (key === 'home') {
        show(0);
      } else if (key === 'end') {
        show(slides.length - 1);
      } else {
        show(index + (['arrowleft', 'pageup'].includes(key) ? -1 : 1));
      }
    } else if (key === 'n') {
      toggleNotes();
    } else if (key === 'o' || (key === 'escape' && overview)) {
      toggleOverview();
    } else if (key === 'f') {
      fullscreen();
    }
  });
  const input = $('#demo-url');
  const feedback = $('#demo-status');
  const validateDemo = (value) => {
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol)
      || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
      || url.username || url.password) {
      throw new Error('Use an http or https URL on localhost, 127.0.0.1, or [::1].');
    }
    return url.href;
  };
  const configured = new URL(window.location).searchParams.get('demo');
  if (configured) {
    try {
      input.value = validateDemo(configured);
    } catch (error) {
      feedback.textContent = error.message;
    }
  }
  $('#demo-form').addEventListener('submit', (event) => {
    event.preventDefault();
    try {
      const url = validateDemo(input.value);
      input.removeAttribute('aria-invalid');
      window.open(url, '_blank', 'noopener,noreferrer');
      feedback.textContent = 'Opening local Studio in a new tab. If it stays blank, start the server or check its port.';
    } catch (error) {
      input.setAttribute('aria-invalid', 'true');
      feedback.textContent = error.message;
      input.focus();
    }
  });
  document.body.classList.add('js');
  const requested = Number(window.location.hash.slice(1));
  show(Number.isInteger(requested) && requested > 0 ? requested - 1 : 0);
})();
