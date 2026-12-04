export default function decorate(block) {
  if (block.querySelector('[role="tablist"]')) return;
  const rows = [...block.children].filter((row) => row.children.length >= 2);
  if (!rows.length) return;
  const list = document.createElement('div');
  list.setAttribute('role', 'tablist');
  list.setAttribute('aria-label', block.dataset.label || 'Content');
  const uid = `tabs-${crypto.randomUUID()}`;
  const buttons = [];
  const panels = [];
  rows.forEach((row, index) => {
    const [label, panel] = row.children;
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label.textContent;
    button.id = `${uid}-tab-${index}`;
    button.setAttribute('role', 'tab');
    button.setAttribute('aria-controls', `${uid}-panel-${index}`);
    panel.id = `${uid}-panel-${index}`;
    panel.setAttribute('role', 'tabpanel');
    panel.setAttribute('aria-labelledby', button.id);
    panel.tabIndex = 0;
    buttons.push(button);
    panels.push(panel);
    list.append(button);
  });
  function activate(index, focus = false) {
    buttons.forEach((button, i) => {
      button.setAttribute('aria-selected', String(i === index));
      button.tabIndex = i === index ? 0 : -1;
      panels[i].hidden = i !== index;
    });
    if (focus) buttons[index].focus();
  }
  const onClick = (event) => {
    const index = buttons.indexOf(event.target.closest('button'));
    if (index >= 0) activate(index);
  };
  const onKey = (event) => {
    const index = buttons.indexOf(event.target);
    if (index < 0 || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : (index + (event.key === 'ArrowRight' ? 1 : -1) + buttons.length) % buttons.length;
    activate(next, true);
  };
  list.addEventListener('click', onClick);
  list.addEventListener('keydown', onKey);
  block.replaceChildren(list, ...panels);
  activate(0);
  return () => {
    list.removeEventListener('click', onClick);
    list.removeEventListener('keydown', onKey);
    block.replaceChildren(...rows.map((row, index) => {
      const label = document.createElement('div');
      label.textContent = buttons[index].textContent;
      const panel = panels[index];
      panel.hidden = false;
      ['id', 'role', 'aria-labelledby', 'tabindex'].forEach((attribute) => panel.removeAttribute(attribute));
      row.replaceChildren(label, panel);
      return row;
    }));
  };
}
