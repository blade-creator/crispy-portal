// An SSO administrator's right is trusted for one hour after sign-in (see
// checkSsoAdmin in backend/src/auth/middleware.js). Past that, /auth/me says
// "adminRecheck": the admin menus stay visible, and opening an admin screen
// signs the administrator in again through SSO to read their groups again.
export const showsAdmin = (user) => Boolean(user?.isAdmin || user?.adminRecheck)

// The SSO sign-in link, back to the given page of the portal afterwards.
// authMode is the selected provider; without it, the server picks it.
export const ssoSignInUrl = (authMode, next) => {
  const base = authMode === 'saml' || authMode === 'oidc' ? `/auth/${authMode}/login` : '/auth/sso/login'
  return next ? `${base}?next=${encodeURIComponent(next)}` : base
}
