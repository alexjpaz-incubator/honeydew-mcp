/** Calls Honeydew's HTTP API as the person with this email. Throws Honeydew's error message if it refuses. */
export function honeydew(env, email) {
  const headers = { 'Content-Type': 'application/json' };
  // Honeydew trusts this header, so it must come from Access and never from the caller.
  if (email) headers['Cf-Access-Authenticated-User-Email'] = email;
  return async (method, path, body) => {
    // The binding reaches the Honeydew Worker itself. Honeydew puts this address in its notifications.
    const res = await env.HONEYDEW.fetch(`https://honeydew.agentjpaz.workers.dev/api${path}`, {
      method, headers, body: body && JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Honeydew answered ${res.status}`);
    return data;
  };
}
