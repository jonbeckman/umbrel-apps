const $ = (id) => document.getElementById(id);

function showError(message) {
  const status = $('status');
  status.textContent = message;
  status.className = 'err';
}

// Same one-time token, on this tile's own origin. T3 reads it from the hash.
function showHere(pairUrl) {
  try {
    const hash = new URL(pairUrl).hash;
    if (!hash.startsWith('#token=')) return;
    $('here').href = `/pair${hash}`;
    $('here').hidden = false;
  } catch {
    $('here').hidden = true;
  }
}

$('create').addEventListener('click', async () => {
  $('create').disabled = true;
  $('status').textContent = 'Creating a link…';
  $('status').className = 'muted';
  $('url').value = '';
  $('here').hidden = true;
  try {
    const res = await fetch('/_umbrel/api/pair', { method: 'POST' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || typeof data.url !== 'string') {
      showError(data.error || 'Could not create a pairing link.');
      return;
    }
    $('url').value = data.url;
    showHere(data.url);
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
