// URL fragments stay in the browser. Remove the code before any authentication request.
export function takePairingTicket(location, replaceUrl) {
  const params = new URLSearchParams(location.hash.replace(/^#/, ''));
  if (!params.has('enroll') && !params.has('pair')) return null;
  replaceUrl(location.pathname + location.search);
  const ticket = params.get('enroll') || '';
  return /^[A-Za-z0-9_-]{43}$/.test(ticket) ? ticket : null;
}
