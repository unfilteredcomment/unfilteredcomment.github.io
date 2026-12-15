export function accountStep(user) {
  if (!user) return 'guest';
  if (user.location_required) return 'location';
  if (!user.membership_active || !user.identity_verified) return 'membership';
  return 'home';
}

export function applyTheme(theme) {
  if (!['system', 'light', 'dark'].includes(theme)) throw new Error('Invalid color theme.');
  document.documentElement.dataset.theme = theme;
}
