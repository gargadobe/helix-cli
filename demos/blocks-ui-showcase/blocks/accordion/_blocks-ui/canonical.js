export default function decorate(block) {
  if (block.querySelector(':scope > details')) return;
  [...block.children].forEach((row) => {
    const [label, content] = row.children;
    if (!label || !content) return;
    const details = document.createElement('details');
    const summary = document.createElement('summary');
    summary.textContent = label.textContent;
    const body = document.createElement('div');
    body.append(...content.childNodes);
    details.append(summary, body);
    row.replaceWith(details);
  });
}
