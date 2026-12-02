const $ = (id) => document.getElementById(id);

function showError(message) {
  const status = $('status');
  status.textContent = message;
  status.className = 'err';
}

$('create').addEventListener('click', async () => {
  $('create').disabled = true;
  $('status').textContent = 'Creating a link…';
  $('status').className = 'muted';
  $('url').value = '';
  try {
    const res = await fetch('/api/pair', { method: 'POST' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || typeof data.url !== 'string') {
      showError(data.error || 'Could not create a pairing link.');
      return;
    }
    $('url').value = data.url;
    $('status').textContent = data.expiresAt ? `Expires ${data.expiresAt}.` : 'Link ready.';
    $('status').className = 'muted';
    $('url').focus();
    $('url').select();
  } catch {
    showError('Could not create a pairing link.');
  } finally {
    $('create').disabled = false;
  }
});

$('copy').addEventListener('click', async () => {
  const url = $('url').value;
  if (!url) return;
  try {
    await navigator.clipboard.writeText(url);
    $('status').textContent = 'Copied.';
    $('status').className = 'muted';
  } catch {
    $('url').focus();
    $('url').select();
    $('status').textContent = 'Select the link and copy it.';
    $('status').className = 'muted';
  }
});
