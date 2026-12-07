import './first-play-tutorial.css';
import {
  createTutorialSteps,
  chooseTutorialDevice,
  DEFAULT_TUTORIAL_BINDINGS,
  type ControlToken,
  type TutorialBindings,
  type TutorialDevice,
  type TutorialInteraction,
} from './tutorial-model';

export interface FirstPlayTutorialOptions {
  getBindings: () => TutorialBindings;
  getReducedMotion: () => boolean;
  getLastInteraction?: () => TutorialInteraction;
  onFinish: () => void;
  motionQuery?: MediaQueryList;
}

export interface FirstPlayTutorial {
  destroy(): void;
}

const MOUSE_SVG = `<svg viewBox="0 0 48 64" aria-hidden="true" focusable="false">
  <path class="mouse-shell" d="M24 3C11 3 5 13 5 27v10c0 14 7 24 19 24s19-10 19-24V27C43 13 37 3 24 3Z"/>
  <path class="mouse-split" d="M5 29h38M24 4v25"/>
  <rect class="mouse-left" x="8" y="8" width="15" height="17" rx="6"/>
  <rect class="mouse-right" x="25" y="8" width="15" height="17" rx="6"/>
  <rect class="mouse-wheel" x="21" y="12" width="6" height="12" rx="3"/>
</svg>`;

const PAD_SVG = `<svg viewBox="0 0 40 30" aria-hidden="true" focusable="false">
  <path d="M13 5h14c5 0 8 3 9 8l3 11c1 5-3 7-6 4l-6-6H13l-6 6c-3 3-7 1-6-4l3-11c1-5 4-8 9-8Z"/>
  <path class="pad-dpad" d="M11 10v8m-4-4h8M27 11h.1M31 15h.1"/>
</svg>`;

function tokenElement(token: ControlToken, reference: boolean): HTMLElement {
  const element = document.createElement('span');
  element.className = `tutorial-token tutorial-${token.kind}${reference ? ' is-reference' : ''}`;
  element.dataset.label = token.label;
  if (token.code) element.dataset.code = token.code;
  if (token.position) element.dataset.position = token.position;
  if (token.mouseButton !== undefined) element.dataset.mouseButton = String(token.mouseButton);
  if (token.kind === 'mouse') {
    element.innerHTML = MOUSE_SVG;
    const cursor = document.createElement('span');
    cursor.className = 'mouse-cursor';
    cursor.setAttribute('aria-hidden', 'true');
    element.appendChild(cursor);
  } else if (token.kind === 'pad') {
    element.innerHTML = PAD_SVG;
  } else if (token.kind === 'touch') {
    element.innerHTML = `<svg viewBox="0 0 32 32" aria-hidden="true" focusable="false"><circle cx="16" cy="16" r="11"/><circle cx="16" cy="16" r="4"/></svg>`;
  } else if (token.kind === 'stick') {
    element.innerHTML = `<span class="stick-demo" aria-hidden="true"><i></i></span>`;
  }
  const label = document.createElement('span');
  label.className = 'token-label';
  label.textContent = token.label;
  element.appendChild(label);
  return element;
}

function tokenSet(tokens: ControlToken[], reference = false): HTMLElement {
  const set = document.createElement('span');
  set.className = `tutorial-token-set${tokens.some(token => token.position) ? ' is-movement' : ''}${reference ? ' is-reference' : ''}`;
  tokens.forEach((token, index) => {
    const element = tokenElement(token, reference);
    element.style.setProperty('--tutorial-delay', `${index * 140}ms`);
    set.appendChild(element);
  });
  return set;
}

/** Native modal dialog supplies the focus trap, inert background, and focus restoration. */
export function mountFirstPlayTutorial(options: FirstPlayTutorialOptions): FirstPlayTutorial {
  const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const dialog = document.createElement('dialog');
  dialog.className = 'first-play-tutorial';
  dialog.lang = 'en';
  dialog.setAttribute('aria-labelledby', 'first-play-tutorial-title');
  dialog.setAttribute('aria-describedby', 'first-play-tutorial-intro');
  dialog.innerHTML = `
    <div class="tutorial-shell">
      <main class="tutorial-card" aria-label="First-play controls tutorial">
        <header class="tutorial-header">
          <div>
            <p class="tutorial-kicker">First play <span aria-hidden="true">·</span> <span data-tutorial-count>1 / 3</span></p>
            <h1 id="first-play-tutorial-title" tabindex="-1"></h1>
            <p id="first-play-tutorial-intro" class="tutorial-intro"></p>
          </div>
          <ol class="tutorial-progress" aria-label="Tutorial progress"></ol>
        </header>
        <div class="tutorial-controls"></div>
        <p class="tutorial-note" hidden></p>
        <p class="tutorial-status sr-only" role="status" aria-live="polite" aria-atomic="true"></p>
        <footer class="tutorial-footer">
          <button class="tutorial-button tutorial-back" type="button">Back</button>
          <span class="tutorial-escape-hint">Escape goes back</span>
          <button class="tutorial-button tutorial-skip" type="button">Skip tutorial</button>
          <button class="tutorial-button tutorial-next" type="button">Next</button>
        </footer>
      </main>
    </div>`;
  document.body.appendChild(dialog);

  const title = dialog.querySelector<HTMLElement>('#first-play-tutorial-title')!;
  const intro = dialog.querySelector<HTMLElement>('#first-play-tutorial-intro')!;
  const count = dialog.querySelector<HTMLElement>('[data-tutorial-count]')!;
  const progress = dialog.querySelector<HTMLElement>('.tutorial-progress')!;
  const controls = dialog.querySelector<HTMLElement>('.tutorial-controls')!;
  const note = dialog.querySelector<HTMLElement>('.tutorial-note')!;
  const status = dialog.querySelector<HTMLElement>('.tutorial-status')!;
  const back = dialog.querySelector<HTMLButtonElement>('.tutorial-back')!;
  const next = dialog.querySelector<HTMLButtonElement>('.tutorial-next')!;
  const skip = dialog.querySelector<HTMLButtonElement>('.tutorial-skip')!;
  const motionQuery = options.motionQuery ?? window.matchMedia('(prefers-reduced-motion: reduce)');
  let stepIndex = 0;
  let finished = false;
  let destroyed = false;

  const bindings = (): TutorialBindings => {
    try { return options.getBindings(); }
    catch { return DEFAULT_TUTORIAL_BINDINGS; }
  };
  const interaction = (): TutorialInteraction => {
    try { return options.getLastInteraction?.() ?? null; }
    catch { return null; }
  };
  const chooseDevice = (): TutorialDevice => chooseTutorialDevice({
    controller: Boolean(bindings().controller),
    coarse: window.matchMedia('(pointer: coarse)').matches,
    lastInteraction: interaction(),
  });
  let device = chooseDevice();

  const syncMotion = (): void => {
    let reduced = true;
    try { reduced = options.getReducedMotion(); } catch { /* Keep the static fallback. */ }
    dialog.classList.toggle('is-reduced-motion', reduced);
    dialog.dataset.reducedMotion = String(reduced);
  };

  const render = (): void => {
    const steps = createTutorialSteps(bindings(), device);
    const step = steps[stepIndex];
    dialog.dataset.step = step.id;
    dialog.dataset.device = device;
    count.textContent = `${stepIndex + 1} / ${steps.length}`;
    title.textContent = step.title;
    intro.textContent = step.intro + (device === 'controller' && stepIndex === 0
      ? ' Use keyboard, mouse, or touch to continue this guide. Controller button names are approximate.' : '');
    progress.replaceChildren(...steps.map((item, index) => {
      const itemElement = document.createElement('li');
      itemElement.className = index === stepIndex ? 'is-current' : index < stepIndex ? 'is-complete' : '';
      if (index === stepIndex) itemElement.setAttribute('aria-current', 'step');
      const label = document.createElement('span');
      label.className = 'sr-only';
      label.textContent = `Step ${index + 1}: ${item.title}${index === stepIndex ? ', current' : ''}`;
      itemElement.appendChild(label);
      return itemElement;
    }));
    controls.replaceChildren(...step.controls.map(control => {
      const article = document.createElement('article');
      article.className = 'tutorial-control';
      article.dataset.action = control.action;
      const heading = document.createElement('h2');
      heading.textContent = control.title;
      const detail = document.createElement('p');
      detail.textContent = control.detail;
      article.append(heading, tokenSet(control.primary), detail);
      if (control.reference?.length) {
        const reference = document.createElement('span');
        reference.className = 'tutorial-reference';
        const referenceLabel = document.createElement('span');
        referenceLabel.className = 'reference-label';
        referenceLabel.textContent = device === 'controller' || device === 'touch' ? 'Keyboard / mouse' : 'Also';
        reference.append(referenceLabel, tokenSet(control.reference, true));
        article.appendChild(reference);
      }
      return article;
    }));
    note.hidden = !step.note;
    note.textContent = step.note ?? '';
    back.disabled = stepIndex === 0;
    next.textContent = stepIndex === steps.length - 1 ? 'Start match' : 'Next';
    status.textContent = `Step ${stepIndex + 1} of ${steps.length}: ${step.title} ${step.intro}`;
    syncMotion();
    if (back.disabled && document.activeElement === back) next.focus();
  };

  const cleanup = (): void => {
    if (destroyed) return;
    destroyed = true;
    window.clearInterval(controllerTimer);
    if (typeof motionQuery.removeEventListener === 'function') motionQuery.removeEventListener('change', syncMotion);
    else motionQuery.removeListener(syncMotion);
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('keyup', blockKey, true);
    dialog.removeEventListener('cancel', onCancel);
    back.removeEventListener('click', onBack);
    next.removeEventListener('click', onNext);
    skip.removeEventListener('click', onSkip);
    if (dialog.open) dialog.close();
    dialog.remove();
    previousFocus?.focus();
  };

  const finish = (): void => {
    if (finished) return;
    finished = true;
    cleanup();
    options.onFinish();
  };
  const goBack = (): void => {
    if (stepIndex === 0) return;
    stepIndex -= 1;
    render();
  };
  function onCancel(event: Event): void {
    event.preventDefault();
    goBack();
  }
  function onBack(): void { goBack(); }
  function onNext(): void {
    if (stepIndex === 2) finish();
    else { stepIndex += 1; render(); }
  }
  function onSkip(): void { finish(); }
  // Leave native Space/Enter/Tab defaults intact, but do not let gameplay or
  // global shortcuts interpret these presses, including a remapped Tab/Enter.
  function blockKey(event: KeyboardEvent): void { event.stopImmediatePropagation(); }
  function onKey(event: KeyboardEvent): void {
    blockKey(event);
    if (event.code === 'Escape') { event.preventDefault(); goBack(); }
    if (event.repeat && (event.code === 'Enter' || event.code === 'Space')) event.preventDefault();
  }

  back.addEventListener('click', onBack);
  next.addEventListener('click', onNext);
  skip.addEventListener('click', onSkip);
  dialog.addEventListener('cancel', onCancel);
  window.addEventListener('keydown', onKey, true);
  window.addEventListener('keyup', blockKey, true);
  if (typeof motionQuery.addEventListener === 'function') motionQuery.addEventListener('change', syncMotion);
  else motionQuery.addListener(syncMotion);
  const controllerTimer = window.setInterval(() => {
    const hasController = Boolean(bindings().controller);
    if (hasController && device !== 'controller') {
      device = 'controller';
      render();
    } else if (!hasController && device === 'controller') {
      device = chooseDevice();
      render();
    }
  }, 500);

  render();
  dialog.showModal();
  title.focus();
  syncMotion();
  return { destroy: cleanup };
}
