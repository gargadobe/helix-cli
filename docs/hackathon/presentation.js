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
  const imageDialog = $('#image-dialog');
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let stories = [];
  let printing = false;
  let imageOrigin;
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
    const mainCount = slides.filter((slide) => !slide.hasAttribute('data-appendix')).length;
    const inAppendix = slides[index].hasAttribute('data-appendix');
    $('#counter').textContent = inAppendix
      ? `Appendix ${index + 1 - mainCount} / ${slides.length - mainCount}`
      : `${index + 1} / ${mainCount}`;
    $('#progress').style.transform = `scaleX(${Math.min(1, (index + 1) / mainCount)})`;
    $('#previous').disabled = index === 0;
    $('#next').disabled = index === slides.length - 1;
    select.value = index;
    notes.textContent = slides[index].querySelector('.speaker-notes').textContent;
    document.title = `AEM Studio | ${slides[index].dataset.title}`;
    stories.forEach((story) => story.activate(!overview && !printing && !document.hidden
      && !imageDialog.open && story.slide === slides[index]));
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
      document.body.classList.add('notes-open');
      $('#notes-toggle').setAttribute('aria-pressed', 'true');
    }
  }
  $('#previous').addEventListener('click', () => show(index - 1));
  $('#next').addEventListener('click', () => show(index + 1));
  select.addEventListener('change', () => show(Number(select.value)));
  $('#overview-toggle').addEventListener('click', toggleOverview);
  $('#notes-toggle').addEventListener('click', toggleNotes);
  $('#fullscreen').addEventListener('click', fullscreen);
  $('#print').addEventListener('click', () => window.print());
  $('#image-close').addEventListener('click', () => imageDialog.close());
  imageDialog.addEventListener('close', () => {
    imageOrigin?.focus({ preventScroll: true });
  });
  document.querySelectorAll('[data-enlarge]').forEach((button) => {
    button.addEventListener('click', () => {
      if (overview) {
        return;
      }
      const image = button.querySelector('img');
      imageOrigin = button;
      $('#image-detail').src = image.src;
      $('#image-detail').alt = image.alt;
      $('#image-caption').textContent = image.alt;
      imageDialog.showModal();
    });
  });
  let printOverview = false;
  window.addEventListener('beforeprint', () => {
    printing = true;
    printOverview = overview;
    overview = false;
    render();
  });
  window.addEventListener('afterprint', () => {
    printing = false;
    overview = printOverview;
    render();
  });
  window.addEventListener('hashchange', () => {
    const position = Number(window.location.hash.slice(1));
    show(Number.isInteger(position) && position > 0 ? position - 1 : 0);
  });
  slides.forEach((slide, position) => {
    const choose = (event) => {
      if (overview && !event.target.closest('a, input, select, form')) {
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
    if (imageDialog.open || event.altKey || event.ctrlKey || event.metaKey || event.defaultPrevented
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

  function createStory(root) {
    const map = root.querySelector('.story-map');
    const svg = root.querySelector('.story-links');
    const tracer = root.querySelector('.story-tracer');
    const beats = [...root.querySelectorAll('.story-beats li')];
    const play = root.querySelector('[data-story-play]');
    const caption = {
      position: root.querySelector('[data-story-position]'),
      title: root.querySelector('[data-story-title]'),
      copy: root.querySelector('[data-story-copy]'),
    };
    const paths = beats.map(() => {
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      svg.append(path);
      return path;
    });
    let active = false;
    let visited = false;
    let playing = false;
    let complete = false;
    let position = 0;
    let animation;
    let size = '';
    const controls = () => {
      root.setAttribute('data-playing', String(playing));
      root.setAttribute('data-motion', reducedMotion.matches ? 'reduced' : 'full');
      play.disabled = reducedMotion.matches;
      play.textContent = playing ? 'Pause' : 'Play';
      if (reducedMotion.matches) {
        play.textContent = 'Motion off';
      }
      play.setAttribute('aria-label', `${playing ? 'Pause' : 'Play'} ${root.dataset.story} animation`);
    };
    const cancel = () => {
      animation?.cancel();
      animation = null;
      playing = false;
      tracer.hidden = true;
      controls();
    };
    const route = (beat) => {
      const bounds = map.getBoundingClientRect();
      const from = map.querySelector(`[data-node="${beat.dataset.from}"]`).getBoundingClientRect();
      const to = map.querySelector(`[data-node="${beat.dataset.to}"]`).getBoundingClientRect();
      const cx = (rect) => rect.left + rect.width / 2 - bounds.left;
      const cy = (rect) => rect.top + rect.height / 2 - bounds.top;
      if (beat.dataset.from === beat.dataset.to) {
        const x = cx(from);
        const y = from.bottom - bounds.top;
        return [[x - 12, y], [x - 12, y + 20], [x + 12, y + 20], [x + 12, y]];
      }
      if (Math.abs(cx(from) - cx(to)) < 2) {
        return [[cx(from), from.bottom < to.top ? from.bottom - bounds.top : from.top - bounds.top],
          [cx(to), from.bottom < to.top ? to.top - bounds.top : to.bottom - bounds.top]];
      }
      const right = cx(from) < cx(to);
      const start = [right ? from.right - bounds.left : from.left - bounds.left, cy(from)];
      const end = [right ? to.left - bounds.left : to.right - bounds.left, cy(to)];
      const middle = (start[0] + end[0]) / 2;
      return [start, [middle, start[1]], [middle, end[1]], end];
    };
    const draw = () => {
      const bounds = map.getBoundingClientRect();
      size = `${bounds.width}:${bounds.height}`;
      svg.setAttribute('viewBox', `0 0 ${bounds.width} ${bounds.height}`);
      beats.forEach((beat, step) => {
        paths[step].setAttribute('d', route(beat).map(([x, y], point) => `${point ? 'L' : 'M'}${x} ${y}`).join(' '));
        paths[step].classList.toggle('is-active', step === position);
      });
    };
    const paint = () => {
      root.setAttribute('data-step', String(position));
      caption.position.textContent = `${position + 1} / ${beats.length}`;
      caption.title.textContent = beats[position].querySelector('strong').textContent;
      caption.copy.textContent = beats[position].querySelector('p').textContent;
      beats.forEach((beat, step) => {
        const button = beat.querySelector('button');
        if (step === position) {
          button.setAttribute('aria-current', 'step');
        } else {
          button.removeAttribute('aria-current');
        }
      });
      map.querySelectorAll('[data-node]').forEach((node) => {
        node.toggleAttribute('data-active', node.dataset.node === beats[position].dataset.to);
      });
      draw();
      controls();
    };
    const run = (advance) => {
      if (!active || reducedMotion.matches) {
        return;
      }
      const points = route(beats[position]);
      const frames = points.map(([x, y], point) => ({
        transform: `translate(${x}px, ${y}px)`,
        opacity: 1,
        offset: (point / (points.length - 1)) * 0.6,
      }));
      const last = frames[frames.length - 1].transform;
      frames.push(
        { transform: last, opacity: 0, offset: 0.75 },
        { transform: last, opacity: 0, offset: 1 },
      );
      tracer.hidden = false;
      animation = tracer.animate(frames, {
        duration: advance ? 4000 : 1000,
        easing: window.getComputedStyle(root).getPropertyValue('--ease-in-out').trim(),
      });
      animation.onfinish = () => {
        animation = null;
        tracer.hidden = true;
        if (advance && playing && position < beats.length - 1) {
          position += 1;
          paint();
          run(true);
        } else {
          complete = advance && position === beats.length - 1;
          playing = false;
          controls();
        }
      };
    };
    const start = (restart = false) => {
      if (restart || complete) {
        cancel();
        position = 0;
        complete = false;
      }
      paint();
      if (!reducedMotion.matches) {
        playing = true;
        if (animation?.playState === 'paused') {
          animation.play();
        } else {
          animation?.cancel();
          run(true);
        }
      }
      controls();
    };
    play.addEventListener('click', () => {
      if (playing) {
        playing = false;
        animation?.pause();
        controls();
      } else {
        start();
      }
    });
    root.querySelector('[data-story-replay]').addEventListener('click', () => start(true));
    beats.forEach((beat, step) => beat.querySelector('button').addEventListener('click', () => {
      cancel();
      complete = false;
      position = step;
      paint();
      run(false);
    }));
    reducedMotion.addEventListener('change', () => {
      cancel();
      if (active) {
        paint();
      }
    });
    new window.ResizeObserver(() => {
      const bounds = map.getBoundingClientRect();
      if (active && size !== `${bounds.width}:${bounds.height}`) {
        cancel();
        paint();
      }
    }).observe(map);
    controls();
    return {
      slide: root.closest('.slide'),
      activate(value) {
        if (value === active) {
          return;
        }
        active = value;
        if (!active) {
          cancel();
        } else {
          paint();
          if (!visited && !reducedMotion.matches) {
            start();
          }
          visited = true;
        }
      },
    };
  }
  stories = [...document.querySelectorAll('[data-story]')].map(createStory);
  document.addEventListener('visibilitychange', () => render());
  document.body.classList.add('js');
  const requested = Number(window.location.hash.slice(1));
  show(Number.isInteger(requested) && requested > 0 ? requested - 1 : 0);
})();
