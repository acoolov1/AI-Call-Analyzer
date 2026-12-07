/**
 * Full page load to an internal path. Used instead of the router when the whole client state
 * must be dropped: after login, after switching company, and when the API rejects the session.
 */
export function hardNavigate(path: string) {
  window.location.assign(path)
}
