const url = new URL('index.html', location.href);
const parameters = new URLSearchParams(location.search);
for (const name of ['checkout', 'identity']) {
  if (parameters.has(name)) url.searchParams.set(name, parameters.get(name));
}
url.searchParams.set('membership', '1');
url.hash = 'account-home';
location.replace(url.href);
