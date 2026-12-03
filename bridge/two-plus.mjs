const eventsUrl = "http://127.0.0.1:48735/v1/events";

// Call from the extension background context with loopback host permission.
export async function readHotkeys(token, position, signal) {
  const url = new URL(eventsUrl);
  if (position) {
    url.searchParams.set("session", position.session);
    url.searchParams.set("after", String(position.cursor));
  }

  const response = await fetch(url, {
    headers: { "X-TwoPlus-Token": token },
    cache: "no-store",
    redirect: "error",
    signal,
  });
  if (!response.ok) {
    throw Object.assign(new Error(`TwoPlus bridge returned HTTP ${response.status}`), {
      status: response.status,
    });
  }

  return response.json();
}
