document.addEventListener('DOMContentLoaded', async () => {
  const gatewayUrlInput = document.getElementById('gatewayUrl');
  const apiTokenInput = document.getElementById('apiToken');
  const defaultDirInput = document.getElementById('defaultDir');
  const excludedDomainsInput = document.getElementById('excludedDomains');
  const forwardHeadersInput = document.getElementById('forwardHeaders');
  const toggleTokenBtn = document.getElementById('toggleTokenBtn');
  const saveBtn = document.getElementById('saveBtn');
  const testBtn = document.getElementById('testBtn');
  const statusMessage = document.getElementById('statusMessage');

  const settings = await chrome.storage.sync.get([
    'gatewayUrl',
    'apiToken',
    'defaultDir',
    'excludedDomains',
    'forwardHeaders',
  ]);
  if (settings.gatewayUrl) gatewayUrlInput.value = settings.gatewayUrl;
  if (settings.apiToken) apiTokenInput.value = settings.apiToken;
  if (settings.defaultDir) defaultDirInput.value = settings.defaultDir;
  if (settings.excludedDomains) excludedDomainsInput.value = settings.excludedDomains;
  forwardHeadersInput.checked = Boolean(settings.forwardHeaders);

  toggleTokenBtn.addEventListener('click', () => {
    if (apiTokenInput.type === 'password') {
      apiTokenInput.type = 'text';
      toggleTokenBtn.textContent = 'Hide';
    } else {
      apiTokenInput.type = 'password';
      toggleTokenBtn.textContent = 'Show';
    }
  });

  saveBtn.addEventListener('click', async () => {
    const url = gatewayUrlInput.value.trim().replace(/\/+$/, '');
    const token = apiTokenInput.value.trim();
    const defaultDir = defaultDirInput.value.trim();
    const excludedDomains = excludedDomainsInput.value.trim();
    const forwardHeaders = Boolean(forwardHeadersInput.checked);

    await chrome.storage.sync.set({
      gatewayUrl: url,
      apiToken: token,
      defaultDir,
      excludedDomains,
      forwardHeaders,
    });

    showMessage('Settings saved!', 'success');
    setTimeout(() => showMessage('', ''), 3000);
  });

  testBtn.addEventListener('click', async () => {
    const url = gatewayUrlInput.value.trim().replace(/\/+$/, '');
    const token = apiTokenInput.value.trim();

    if (!url || !token) {
      showMessage('Please enter both URL and Token', 'error');
      return;
    }

    testBtn.disabled = true;
    showMessage('Testing connection & token...', '');

    try {
      const res = await fetch(`${url}/api/auth/me`, {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });

      if (res.ok) {
        const user = await res.json().catch(() => ({}));
        const label = user?.username ? `Authenticated as ${user.username}` : 'Connection & token verified!';
        showMessage(label, 'success');
      } else if (res.status === 401 || res.status === 403) {
        showMessage('Authentication failed: invalid or revoked token', 'error');
      } else {
        showMessage(`Connection failed: HTTP ${res.status}`, 'error');
      }
    } catch (e) {
      showMessage(`Connection failed: ${e.message}`, 'error');
    } finally {
      testBtn.disabled = false;
    }
  });

  function showMessage(msg, type) {
    statusMessage.textContent = msg;
    statusMessage.className = type ? `msg-${type}` : '';
  }
});
