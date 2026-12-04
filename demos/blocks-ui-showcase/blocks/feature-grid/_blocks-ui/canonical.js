export default function decorate(block) {
  [...block.children].forEach((row) => row.classList.add('feature-grid-item'));
}
