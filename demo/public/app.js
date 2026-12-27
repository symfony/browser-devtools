const result = document.getElementById('result');

// 127.0.0.1 and localhost serve the same demo as two origins.
function otherOrigin(path) {
  const url = new URL(path, location.href);
  url.hostname = url.hostname === 'localhost' ? '127.0.0.1' : 'localhost';
  return url.href;
}

async function call(method, url, crossOrigin = false) {
  const headers = { Accept: 'application/json' };
  const init = { method, headers };
  if (crossOrigin) {
    url = otherOrigin(url);
    if (method === 'POST') {
      headers['Content-Type'] = 'application/json';
      init.body = '{}';
    }
  }
  try {
    const response = await fetch(url, init);
    result.textContent = `${method} ${url}: ${response.status} ${response.statusText}`;
  } catch (error) {
    result.textContent = `${method} ${url} failed: ${error.message}`;
  }
}

for (const button of document.querySelectorAll('button[data-url]')) {
  button.addEventListener('click', () =>
    call(button.dataset.method, button.dataset.url, button.hasAttribute('data-cross-origin')),
  );
}

if (result) {
  call('GET', '/api/items');
}
