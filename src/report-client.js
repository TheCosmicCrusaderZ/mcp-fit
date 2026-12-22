const search = document.querySelector('input');
const filter = document.querySelector('select');
const groups = Array.from(document.querySelectorAll('[data-group]'), section => ({
  section, entries: Array.from(section.querySelectorAll('[data-entry]'), el => ({ el, text: el.textContent.toLowerCase() }))
}));
function update() {
  const query = search.value.trim().toLowerCase();
  let total = 0;
  for (const { section, entries } of groups) {
    let count = 0;
    for (const { el, text } of entries) {
      el.hidden = (filter.value && filter.value !== el.dataset.kind) || !text.includes(query);
      if (!el.hidden) count++;
    }
    section.hidden = count === 0 && Boolean(query || filter.value);
    section.querySelector('h2 span').textContent = count;
    total += count;
  }
  document.getElementById('empty').hidden = total > 0 || !(query || filter.value);
}
search.addEventListener('input', update);
filter.addEventListener('change', update);
document.addEventListener('click', async event => {
  const button = event.target.closest('.copy');
  if (!button) return;
  const target = button.closest('[data-entry]').querySelector('.content, pre');
  try {
    await navigator.clipboard.writeText(target.innerText);
    button.textContent = 'Copied';
  } catch {
    const range = document.createRange();
    range.selectNodeContents(target);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    button.textContent = 'Selected';
  }
  setTimeout(() => { button.textContent = 'Copy'; }, 1800);
});
