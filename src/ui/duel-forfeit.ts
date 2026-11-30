/** The first press arms the action; only a second press leaves the duel. */
export function createDuelForfeit(onConfirm: () => void): HTMLButtonElement {
  const leave = document.createElement('button');
  leave.type = 'button';
  leave.className = 'online-forfeit';
  leave.textContent = 'Sair';
  let armed = false;
  let timer = 0;
  leave.addEventListener('click', () => {
    if (!armed) {
      armed = true;
      leave.textContent = 'Confirmar saída';
      leave.classList.add('is-armed');
      timer = window.setTimeout(() => {
        armed = false;
        leave.textContent = 'Sair';
        leave.classList.remove('is-armed');
      }, 2600);
      return;
    }
    window.clearTimeout(timer);
    onConfirm();
  });
  return leave;
}
