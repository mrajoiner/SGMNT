// Keep old invitation links working after moving the dashboard to /workspace.
if (location.pathname === '/' && new URLSearchParams(location.hash.slice(1)).has('invite')) {
  location.replace('/workspace'+location.hash);
}
