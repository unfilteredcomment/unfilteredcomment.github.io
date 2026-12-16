import { ApiError, createApiClient } from './api-client.mjs';
import { safeExternalUrl } from './url-safety.mjs';
import { accountStep, applyTheme } from './account.mjs';
import { initializeMembership } from './membership.js';
import { createTokenActions } from './token-actions.mjs';
import { sourceRecord, stopReadAloud } from './source-record.mjs';

const api = createApiClient(document.querySelector('meta[name="api-origin"]').content);
const authForm = document.querySelector('#auth-form');
const authMessage = document.querySelector('#auth-message');
const accountStatus = document.querySelector('#account-status');
const usernameField = document.querySelector('#username-field');
const authModeLabel = document.querySelector('#auth-mode-label');
const authTitle = document.querySelector('#auth-title');
const authSubmit = document.querySelector('#auth-submit');
const switchAuthMode = document.querySelector('#switch-auth-mode');
const discussionList = document.querySelector('#discussion-list');
const discussionSection = document.querySelector('#verified-discussions');
const discussionStatus = document.querySelector('#discussion-status');
const loadMoreButton = document.querySelector('#load-more-discussions');
const signInButton = document.querySelector('#sign-in-button');
const registerButton = document.querySelector('#register-button');
const signOutButton = document.querySelector('#sign-out-button');
const articleTools = document.querySelector('#article-tools');
const searchForm = document.querySelector('#article-search-form');
const submitForm = document.querySelector('#article-submit-form');
const articleQuery = document.querySelector('#article-query');
const articleText = document.querySelector('#article-text');
const articleMessage = document.querySelector('#article-message');
const locationForm = document.querySelector('#location-form');
const locationMessage = document.querySelector('#location-message');
const state = {
  authMode: 'login', user: null, posts: [], nextBefore: null, loadingMore: false,
  location: null, search: null, session: 0, searchVersion: 0, feedVersion: 0, sort: 'recent',
  approvedComments: new Set(), removals: new Map()
};
const dashboard = document.querySelector('#account-dashboard');
const settings = document.querySelector('#account-settings');
const settingsMessage = document.querySelector('#settings-message');
const themeSelect = document.querySelector('#color-theme');
const tokenActions = createTokenActions({
  api,
  getSession: () => state.session,
  onBalance: wallet => {
    document.querySelector('#wallet-balance').textContent = `${wallet.token_balance} tokens`;
    message(document.querySelector('#dashboard-message'), '');
  },
  onBalanceError: error => {
    document.querySelector('#wallet-balance').textContent = 'Unavailable';
    message(document.querySelector('#dashboard-message'),
      `Could not reload your balance: ${errorText(error)} Use Refresh balance to try again.`, 'error');
  }
});
const membership = initializeMembership({ api, onBalanceChange: () => tokenActions.refresh(), onUserChange: async user => {
  state.user = user;
  updateAccountView();
  if (accountStep(user) === 'home') {
    await Promise.all([loadDashboard(), loadDiscussions().then(openLinkedDiscussion)]);
  }
} });

function updateAccountView() {
  const step = accountStep(state.user);
  const home = step === 'home';
  document.querySelector('.site-header .brand').href = step === 'guest' ? '#top' : '#account-home';
  document.body.classList.toggle('account-mode', step !== 'guest');
  document.querySelector('#community-intro').hidden = step !== 'guest';
  dashboard.hidden = !home;
  locationForm.hidden = step !== 'location';
  document.querySelector('#article-search-tools').hidden = !home;
  articleTools.hidden = !home && step !== 'location';
  if (!state.user) return;
  const suffix = step === 'location' ? 'Save your ZIP-code area to continue account setup.'
    : step === 'membership' ? 'Next: verify identity and confirm paid membership.'
      : 'Your membership is active. Join a discussion below.';
  accountStatus.textContent = `Signed in as ${state.user.username}. ${suffix}`;
  document.querySelector('#dashboard-title').textContent = `Welcome, ${state.user.username}.`;
  document.querySelector('#dashboard-summary').textContent = state.user.membership_expires_at
    ? `Membership active through ${formatDate(state.user.membership_expires_at)}.`
    : 'Your membership is active.';
  renderDiscussions();
}

async function loadDashboard() {
  const session = state.session;
  message(document.querySelector('#dashboard-message'), '');
  document.querySelector('#wallet-balance').textContent = 'Loading...';
  await Promise.all([
    (async () => {
      try {
        const { preferences } = await api.profile.preferences();
        if (session !== state.session) return;
        applyTheme(preferences.color_theme);
        themeSelect.value = preferences.color_theme;
      } catch (error) {
        if (session === state.session) message(settingsMessage, `Could not load your saved theme: ${errorText(error)}`, 'error');
      }
    })(),
    tokenActions.refresh()
  ]);
}

function message(element, value, kind = '') {
  element.textContent = value;
  element.classList.toggle('is-error', kind === 'error');
  element.classList.toggle('is-success', kind === 'success');
}

function errorText(error) {
  if (error instanceof ApiError) {
    if (error.status === 0) return 'The API could not be reached. Check the connection and try again.';
    return error.message;
  }
  return error instanceof Error ? error.message : 'Something went wrong. Please try again.';
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function setAuthMode(mode) {
  state.authMode = mode;
  const registering = mode === 'register';
  usernameField.hidden = !registering;
  usernameField.querySelector('input').required = registering;
  authModeLabel.textContent = registering ? 'NEW ACCOUNT' : 'YOUR ACCOUNT';
  authTitle.textContent = registering ? 'Create account' : 'Sign in';
  authSubmit.textContent = registering ? 'Create account' : 'Sign in';
  switchAuthMode.textContent = registering ? 'Already have an account? Sign in' : 'Create an account';
  const password = authForm.querySelector('[name="password"]');
  password.autocomplete = registering ? 'new-password' : 'current-password';
  password.minLength = registering ? 8 : 0;
  message(authMessage, '');
}

function openAuthForm(mode) {
  setAuthMode(mode);
  authForm.hidden = false;
  authForm.querySelector('[name="username"]').value = '';
  authForm.querySelector('[name="email"]').value = '';
  authForm.querySelector('[name="password"]').value = '';
  authForm.querySelector(mode === 'register' ? '[name="username"]' : '[name="email"]').focus();
}

function updateAccount() {
  stopReadAloud();
  state.session++;
  tokenActions.reset();
  state.approvedComments.clear();
  state.removals.clear();
  document.querySelector('#wallet-balance').textContent = '';
  state.posts = [];
  state.nextBefore = null;
  state.loadingMore = false;
  state.feedVersion++;
  membership.reset();
  settings.hidden = true;
  document.querySelector('#settings-button').setAttribute('aria-expanded', 'false');
  message(settingsMessage, '');
  applyTheme('system');
  themeSelect.value = 'system';
  loadMoreButton.hidden = true;
  message(discussionStatus, '');
  resetSearch();
  state.location = null;
  document.querySelector('#location-zip').value = '';
  message(locationMessage, '');
  const signedIn = Boolean(state.user);
  articleTools.hidden = !signedIn;
  document.querySelector('#article-search-tools').hidden = true;
  signInButton.hidden = signedIn;
  registerButton.hidden = signedIn;
  signOutButton.hidden = !signedIn;
  authForm.hidden = true;
  if (!signedIn) {
    accountStatus.textContent = 'Sign in and verify your account to access discussions.';
  } else {
    const membership = state.user.membership_active
      ? 'Active membership'
      : 'Active membership required to comment';
    accountStatus.textContent = `Signed in as ${state.user.username}. ${membership}.`;
    if (!state.user.identity_verified) accountStatus.textContent += ' Complete identity verification on the membership page to access discussions.';
  }
  renderDiscussions();
  updateAccountView();
  if (signedIn) loadLocation();
}

function resetSearch() {
  state.searchVersion++;
  state.search = null;
  submitForm.hidden = true;
  articleText.value = '';
  message(articleMessage, '');
}

function locationSummary() {
  return state.location
    ? `Self-reported area: ${state.location.county}, ${state.location.state}; ${state.location.region}; ${state.location.country}.`
    : 'Submit your ZIP code to finish account setup. This step is required before using account features.';
}

function updateLocationGate() {
  const required = !state.location;
  state.user.location_required = required;
  updateAccountView();
  if (canReadDiscussions()) {
    loadDashboard();
    loadDiscussions().then(openLinkedDiscussion);
    if (new URLSearchParams(location.search).has('checkout')) membership.show(state.user);
  } else if (!required) {
    membership.show(state.user);
  }
  if (required) {
    document.querySelector('#location-zip').focus();
    locationForm.scrollIntoView({ block: 'center' });
  }
}

async function loadLocation() {
  const session = state.session;
  try {
    const result = await api.profile.location();
    if (session !== state.session) return;
    state.location = result.location;
    message(locationMessage, locationSummary());
    updateLocationGate();
  } catch (error) {
    if (session === state.session) {
      articleTools.hidden = false;
      locationForm.hidden = false;
      message(locationMessage, `Could not load your location: ${errorText(error)} Save it below or sign in again.`, 'error');
    }
  }
}

async function saveLocation(zip) {
  const session = state.session;
  const buttons = locationForm.querySelectorAll('button');
  buttons.forEach(button => { button.disabled = true; });
  try {
    const result = await api.profile.setLocation(zip);
    if (session !== state.session) return;
    state.location = result.location;
    document.querySelector('#location-zip').value = '';
    message(locationMessage, locationSummary(), 'success');
    updateLocationGate();
  } catch (error) {
    if (session === state.session) message(locationMessage, errorText(error), 'error');
  } finally {
    buttons.forEach(button => { button.disabled = false; });
  }
}

async function openDiscussion(postId) {
  if (!canReadDiscussions()) return;
  const session = state.session;
  const { post } = await api.posts.get(postId);
  if (session !== state.session || !canReadDiscussions()) return;
  // Merged discussions resolve to the surviving post, so use the id the API returned.
  const openId = post.post_id;
  if (!state.posts.some(item => item.post_id === openId)) state.posts.unshift(post);
  renderDiscussions();
  history.replaceState(null, '', `#post=${openId}`);
  const card = document.getElementById(`post-${openId}`);
  card.focus();
  card.scrollIntoView({ block: 'start', behavior: 'smooth' });
  card.querySelector('.discussion-toggle').click();
}

function postedText(result) {
  if (result.post.reward_awarded) return `New article posted. ${result.post.reward_tokens} reward tokens awarded.`;
  if (result.post.reward_held) {
    return `New article posted. It overlaps another article, so the ${result.post.reward_tokens}-token reward is held until an administrator reviews it.`;
  }
  return 'New article posted. New-post rewards are currently disabled.';
}

async function searchArticle(event) {
  event.preventDefault();
  resetSearch();
  const version = state.searchVersion;
  const session = state.session;
  const query = articleQuery.value.trim();
  const body = /^https?:\/\//i.test(query) ? { source_url: query } : { content: query };
  const button = document.querySelector('#article-search-button');
  button.disabled = true;
  message(articleMessage, 'Checking existing articles...');
  try {
    const result = await api.posts.search(body);
    if (version !== state.searchVersion || session !== state.session) return;
    if (result.existing_post_id) {
      await openDiscussion(result.existing_post_id);
      message(articleMessage, 'This article already has a discussion. You have been taken to it.');
      return;
    }
    state.search = body;
    articleText.value = body.content || '';
    submitForm.hidden = false;
    message(articleMessage, result.overlap_review
      ? 'No exact match, but this text overlaps another article. You can submit it; an administrator will review it before any new-post reward is paid.'
      : 'No match found. Include article text below; we will check again before creating a post.');
    articleText.focus();
  } catch (error) {
    if (version === state.searchVersion && session === state.session) {
      message(articleMessage, errorText(error), 'error');
    }
  } finally {
    button.disabled = false;
  }
}

async function submitArticle(event) {
  event.preventDefault();
  if (!state.search || document.querySelector('#article-submit-button').disabled) return;
  const session = state.session;
  const version = state.searchVersion;
  const body = { ...state.search, content: articleText.value.trim() };
  const button = document.querySelector('#article-submit-button');
  const searchButton = document.querySelector('#article-search-button');
  button.disabled = true;
  searchButton.disabled = true;
  articleQuery.disabled = true;
  articleText.disabled = true;
  message(articleMessage, 'Rechecking article and submitting...');
  try {
    const search = await api.posts.search(body);
    if (session !== state.session || version !== state.searchVersion) return;
    if (search.existing_post_id) {
      await openDiscussion(search.existing_post_id);
      submitForm.hidden = true;
      message(articleMessage, 'A matching discussion already exists. Continue there; no new-post reward was issued.');
      return;
    }
    const result = await api.posts.create({ ...body, search_token: search.search_token });
    if (session !== state.session) return;
    resetSearch();
    await openDiscussion(result.post.post_id);
    const archiveNotice = result.archive_status === 'unavailable'
      ? ` The original page could not be captured: ${result.archive_error}. Your submitted text is saved.` : '';
    message(articleMessage, postedText(result) + archiveNotice, 'success');
  } catch (error) {
    if (session !== state.session) return;
    if (error instanceof ApiError && error.status === 409 && error.body.existing_post_id) {
      try {
        await openDiscussion(error.body.existing_post_id);
        resetSearch();
        message(articleMessage, 'Another member submitted this article first. Continue in the existing discussion.');
      } catch (navigationError) {
        message(articleMessage, errorText(navigationError), 'error');
      }
    } else {
      message(articleMessage, errorText(error), 'error');
    }
  } finally {
    if (session === state.session && canReadDiscussions()) await tokenActions.refresh();
    button.disabled = false;
    searchButton.disabled = false;
    articleQuery.disabled = false;
    articleText.disabled = false;
  }
}

async function submitAuth(event) {
  event.preventDefault();
  const data = new FormData(authForm);
  const credentials = {
    email: String(data.get('email')).trim(),
    password: String(data.get('password'))
  };
  if (state.authMode === 'register') credentials.username = String(data.get('username')).trim();
  if (authSubmit.disabled) return;
  authSubmit.disabled = true;
  switchAuthMode.disabled = true;
  message(authMessage, state.authMode === 'register' ? 'Creating your account…' : 'Signing in…');
  try {
    const result = state.authMode === 'register'
      ? await api.auth.register(credentials)
      : await api.auth.login(credentials);
    api.setToken(result.token);
    state.user = result.user;
    authForm.reset();
    updateAccount();
    if (!/^#post=/.test(location.hash)) history.replaceState(null, '', `${location.pathname}${location.search}#account-home`);
    document.querySelector('#account-home').scrollIntoView({ block: 'start' });
  } catch (error) {
    message(authMessage, errorText(error), 'error');
  } finally {
    authSubmit.disabled = false;
    switchAuthMode.disabled = false;
  }
}

function formatDate(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium'
  }).format(date);
}

function renderComment(comment) {
  const item = element('article', 'comment-item');
  const byline = element('p', 'comment-byline');
  byline.append(element('strong', '', comment.user.username));
  const date = formatDate(comment.created_at);
  if (date) byline.append(document.createTextNode(` · ${date}`));
  item.append(byline, element('p', 'comment-content', comment.content));
  if (canReadDiscussions()) {
    const action = `approve:${comment.comment_id}`;
    const button = element('button', 'text-button comment-uplike',
      state.approvedComments.has(comment.comment_id) ? 'Upliked' : 'Uplike (1 token)');
    button.type = 'button';
    button.disabled = state.approvedComments.has(comment.comment_id) || Boolean(tokenActions.pending(action)?.busy);
    button.setAttribute('aria-pressed', String(state.approvedComments.has(comment.comment_id)));
    const status = element('p', 'form-message');
    status.setAttribute('role', 'status');
    button.addEventListener('click', async () => {
      if (button.disabled || !canReadDiscussions()) return;
      const session = state.session;
      button.disabled = true;
      message(status, 'Submitting uplike...');
      try {
        await tokenActions.run(action, { comment_id: comment.comment_id },
          (body, key) => api.comments.approve(body.comment_id, key));
        if (session !== state.session) return;
        state.approvedComments.add(comment.comment_id);
        message(status, 'Upliked. 1 token charged.', 'success');
      } catch (error) {
        if (session !== state.session) return;
        if (error instanceof ApiError && error.status === 400 &&
            error.message === 'Comment already approved by this user') {
          state.approvedComments.add(comment.comment_id);
          message(status, 'You already upliked this comment. No additional tokens charged.');
        } else {
          message(status, errorText(error), 'error');
        }
      } finally {
        if (session === state.session) {
          const approved = state.approvedComments.has(comment.comment_id);
          button.disabled = approved;
          button.textContent = approved ? 'Upliked'
            : tokenActions.pending(action) ? 'Retry uplike (same request)' : 'Uplike (1 token)';
          button.setAttribute('aria-pressed', String(approved));
        }
      }
    });
    item.append(button, status);
  }
  return item;
}

async function loadComments(postId, commentsArea, { append = false, after } = {}) {
  if (!canReadDiscussions()) return;
  const session = state.session;
  const version = String(Number(commentsArea.dataset.requestVersion || 0) + 1);
  commentsArea.dataset.requestVersion = version;
  const scope = commentsArea.querySelector('select').value;
  const status = commentsArea.querySelector('.comment-status');
  const more = commentsArea.querySelector('.load-more-comments');
  more.disabled = true;
  message(status, 'Loading comments…');
  try {
    const result = await api.posts.comments(postId, { after, scope });
    if (session !== state.session || !canReadDiscussions() ||
        commentsArea.dataset.requestVersion !== version || !commentsArea.isConnected) return;
    const list = commentsArea.querySelector('.comment-list');
    if (!append) list.replaceChildren();
    if (!result.comments.length && !append) {
      list.append(element('p', 'empty-comments', 'No comments in this scope yet. Try All or start the conversation.'));
    } else {
      for (const comment of result.comments) list.append(renderComment(comment));
    }
    commentsArea.dataset.nextAfter = result.next_after || '';
    more.hidden = !result.next_after;
    message(status, '');
  } catch (error) {
    if (commentsArea.dataset.requestVersion === version) message(status, errorText(error), 'error');
  } finally {
    if (commentsArea.dataset.requestVersion === version) more.disabled = false;
  }
}

function addCommentForm(postId, commentsArea) {
  if (!state.user) {
    commentsArea.append(element('p', 'membership-gate', 'Sign in to join this discussion.'));
    return;
  }
  if (state.user.location_required) {
    commentsArea.append(element('p', 'membership-gate', 'Submit your ZIP code above to finish account setup before commenting.'));
    return;
  }
  if (!state.user.membership_active) {
    const gate = element('p', 'membership-gate', 'An active annual membership is required to comment. ');
    const link = element('a', '', 'View membership');
    link.href = 'membership.html';
    gate.append(link);
    commentsArea.append(gate);
    return;
  }
  const form = element('form', 'comment-form');
  const action = `comment:${postId}`;
  const label = element('label', '', 'Add your perspective');
  const input = element('textarea');
  input.name = 'content';
  input.rows = 3;
  input.maxLength = 5000;
  input.required = true;
  input.placeholder = 'Keep it thoughtful and on topic.';
  const pending = tokenActions.pending(action);
  if (pending) input.value = pending.body.content;
  input.readOnly = Boolean(pending);
  label.append(input);
  const actions = element('div', 'comment-form-actions');
  const submit = element('button', 'button button-light', 'Post comment');
  submit.type = 'submit';
  submit.disabled = Boolean(pending?.busy);
  if (pending) submit.textContent = 'Retry comment (same request)';
  actions.append(submit, element('span', 'comment-cost', 'A top-level comment costs 2 tokens.'));
  const status = element('p', 'form-message');
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  form.append(label, actions, status);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (submit.disabled || !canReadDiscussions()) return;
    const session = state.session;
    submit.disabled = true;
    input.readOnly = true;
    message(status, 'Posting comment…');
    try {
      await tokenActions.run(action, { post_id: postId, content: input.value.trim() },
        (body, key) => api.comments.create(body, key));
      if (session !== state.session) return;
      input.value = '';
      await loadComments(postId, commentsArea);
      message(status, 'Comment posted.', 'success');
    } catch (error) {
      if (session === state.session) message(status, errorText(error), 'error');
    } finally {
      if (session === state.session) {
        submit.disabled = false;
        input.readOnly = Boolean(tokenActions.pending(action));
        submit.textContent = input.readOnly ? 'Retry comment (same request)' : 'Post comment';
      }
    }
  });
  commentsArea.append(form);
}

function addRemovalForm(postId, card) {
  if (!canReadDiscussions()) return;
  const details = element('details', 'post-removal');
  details.append(element('summary', '', 'Request post removal (30,000 tokens)'));
  const form = element('form', 'removal-form');
  const action = `removal:${postId}`;
  const label = element('label', '', 'Reason for requesting removal');
  const input = element('textarea');
  input.name = 'reason';
  input.rows = 3;
  input.required = true;
  label.append(input);
  const consentLabel = element('label', 'removal-consent');
  const consent = element('input');
  consent.type = 'checkbox';
  consent.required = true;
  consentLabel.append(consent, document.createTextNode(
    'I authorize a non-refundable 30,000-token charge. Removal may require administrator approval.'));
  const button = element('button', 'button button-outline', 'Pay 30,000 tokens and request removal');
  button.type = 'submit';
  const status = element('p', 'form-message');
  status.setAttribute('role', 'status');
  const pending = tokenActions.pending(action);
  const submitted = state.removals.get(postId);
  if (pending) {
    input.value = pending.body.reason;
    consent.checked = true;
    button.textContent = 'Retry removal (same request)';
  }
  input.readOnly = Boolean(pending || submitted);
  consent.disabled = Boolean(pending || submitted);
  button.disabled = Boolean(pending?.busy || submitted);
  if (submitted) message(status, 'Removal request pending review. 30,000 tokens charged.', 'success');
  form.append(label, consentLabel, button, status);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (button.disabled || !canReadDiscussions()) return;
    const session = state.session;
    button.disabled = true;
    input.readOnly = true;
    consent.disabled = true;
    message(status, 'Submitting paid removal request...');
    try {
      const result = await tokenActions.run(action, { post_id: postId, reason: input.value.trim() },
        (body, key) => api.posts.requestRemoval(body.post_id, body.reason, key));
      if (session !== state.session) return;
      state.removals.set(postId, result.removal_request);
      if (result.removal_request.status === 'approved') {
        state.posts = state.posts.filter(post => post.post_id !== postId);
        renderDiscussions();
        message(discussionStatus, 'Post removed. 30,000 tokens charged.', 'success');
      } else {
        message(status, 'Removal request pending review. 30,000 tokens charged.', 'success');
      }
    } catch (error) {
      if (session === state.session) message(status, errorText(error), 'error');
    } finally {
      if (session === state.session) {
        const retained = Boolean(tokenActions.pending(action));
        const submitted = state.removals.has(postId);
        input.readOnly = retained || submitted;
        consent.disabled = retained || submitted;
        button.disabled = submitted;
        button.textContent = submitted ? 'Removal requested'
          : retained ? 'Retry removal (same request)' : 'Pay 30,000 tokens and request removal';
      }
    }
  });
  details.append(form);
  card.append(details);
}

function discussionCard(post) {
  const card = element('article', 'discussion-card');
  card.id = `post-${post.post_id}`;
  card.tabIndex = -1;
  const header = element('div', 'discussion-card-header');
  const meta = element('p', 'discussion-byline');
  meta.append(document.createTextNode(`Shared by ${post.user.username}`));
  const date = formatDate(post.created_at);
  if (date) meta.append(document.createTextNode(` · ${date}`));
  if (Number.isSafeInteger(post.comment_count)) {
    meta.append(document.createTextNode(` · ${post.comment_count} comments`));
  }
  const sourceUrl = safeExternalUrl(post.source_url);
  const sourceText = typeof post.source_url === 'string' && post.source_url
    ? post.source_url : String(post.content || '');
  const source = sourceUrl ? element('a', 'source-link', post.source_url)
    : element('p', 'discussion-excerpt', sourceText.slice(0, 500));
  if (sourceUrl) {
    source.href = sourceUrl;
    source.target = '_blank';
    source.rel = 'noopener noreferrer';
    source.setAttribute('aria-label', `Open source article shared by ${post.user.username}`);
  }
  const commentsButton = element('button', 'text-button discussion-toggle', 'View discussion');
  commentsButton.type = 'button';
  commentsButton.setAttribute('aria-expanded', 'false');
  const commentsArea = element('div', 'comments-area');
  commentsArea.hidden = true;
  const scopeLabel = element('label', 'comment-scope', 'Comment surroundings');
  const scopeSelect = element('select');
  for (const [value, text] of [
    ['county', 'County'], ['state', 'State'], ['region', 'Region'], ['country', 'Country'], ['all', 'All']
  ]) {
    const option = element('option', '', text);
    option.value = value;
    option.disabled = value !== 'all' && (!state.user?.identity_verified || !state.location);
    scopeSelect.append(option);
  }
  scopeSelect.value = 'all';
  scopeSelect.addEventListener('change', () => {
    commentsArea.querySelector('.comment-list').replaceChildren();
    commentsArea.dataset.nextAfter = '';
    loadComments(post.post_id, commentsArea);
  });
  scopeLabel.append(scopeSelect);
  commentsArea.append(
    scopeLabel,
    element('p', 'form-note', 'Local filters use self-reported ZIP-code areas, not verified residence. All includes everyone.'),
    element('p', 'comment-status form-message'),
    element('div', 'comment-list')
  );
  const moreComments = element('button', 'text-button load-more-comments', 'Load older comments');
  moreComments.type = 'button';
  moreComments.hidden = true;
  moreComments.addEventListener('click', () =>
    loadComments(post.post_id, commentsArea, { append: true, after: commentsArea.dataset.nextAfter })
  );
  commentsArea.append(moreComments);
  addCommentForm(post.post_id, commentsArea);
  commentsButton.addEventListener('click', async () => {
    const opening = commentsArea.hidden;
    commentsArea.hidden = !opening;
    commentsButton.setAttribute('aria-expanded', String(opening));
    commentsButton.textContent = opening ? 'Hide discussion' : 'View discussion';
    if (opening && !commentsArea.dataset.loaded) {
      commentsArea.dataset.loaded = 'true';
      await loadComments(post.post_id, commentsArea);
    }
  });
  header.append(meta, source);
  const session = state.session;
  card.append(header, sourceRecord({
    postId: post.post_id, load: id => api.posts.archive(id),
    isCurrent: () => session === state.session && canReadDiscussions()
  }), commentsButton, commentsArea);
  addRemovalForm(post.post_id, card);
  return card;
}

function canReadDiscussions() {
  return accountStep(state.user) === 'home' && Boolean(state.location);
}

function renderDiscussions() {
  stopReadAloud();
  discussionSection.hidden = !canReadDiscussions();
  discussionList.replaceChildren(...(canReadDiscussions() ? state.posts.map(discussionCard) : []));
}

async function loadDiscussions({ append = false } = {}) {
  const button = loadMoreButton;
  if (!canReadDiscussions() || state.loadingMore) return;
  const session = state.session;
  const version = state.feedVersion;
  state.loadingMore = true;
  button.disabled = true;
  message(discussionStatus, append ? 'Loading more discussions…' : 'Loading discussions…');
  try {
    const result = await api.posts.list({ sort: state.sort, ...(append && state.nextBefore ? { before: state.nextBefore } : {}) });
    if (session !== state.session || version !== state.feedVersion || !canReadDiscussions()) return;
    state.posts = append
      ? [...state.posts, ...result.posts.filter(post => !state.posts.some(item => item.post_id === post.post_id))]
      : result.posts;
    state.nextBefore = result.next_before;
    renderDiscussions();
    button.hidden = !state.nextBefore;
    message(discussionStatus, state.posts.length
      ? `${state.posts.length} discussion${state.posts.length === 1 ? '' : 's'} loaded.`
      : 'No discussions yet.');
  } catch (error) {
    if (session === state.session && version === state.feedVersion && canReadDiscussions()) {
      message(discussionStatus, `Could not load discussions: ${errorText(error)}`, 'error');
    }
  } finally {
    if (session === state.session && version === state.feedVersion) {
      state.loadingMore = false;
      button.disabled = false;
    }
  }
}

signInButton.addEventListener('click', () => openAuthForm('login'));
registerButton.addEventListener('click', () => openAuthForm('register'));
signOutButton.addEventListener('click', () => {
  api.setToken(null);
  state.user = null;
  updateAccount();
});
document.querySelector('#close-auth-button').addEventListener('click', () => { authForm.hidden = true; });
switchAuthMode.addEventListener('click', () =>
  openAuthForm(state.authMode === 'login' ? 'register' : 'login')
);
authForm.addEventListener('submit', submitAuth);
searchForm.addEventListener('submit', searchArticle);
articleQuery.addEventListener('input', resetSearch);
submitForm.addEventListener('submit', submitArticle);
locationForm.addEventListener('submit', event => {
  event.preventDefault();
  saveLocation(document.querySelector('#location-zip').value);
});
document.querySelector('#refresh-discussions').addEventListener('click', () => {
  loadDiscussions();
  if (canReadDiscussions()) tokenActions.refresh();
});
document.querySelector('#refresh-balance').addEventListener('click', () => {
  if (canReadDiscussions()) tokenActions.refresh();
});
function refreshVisibleBalance() {
  if (canReadDiscussions() && document.visibilityState === 'visible') tokenActions.refresh();
}
window.addEventListener('focus', refreshVisibleBalance);
document.addEventListener('visibilitychange', refreshVisibleBalance);
setInterval(refreshVisibleBalance, 15000);
loadMoreButton.addEventListener('click', () => loadDiscussions({ append: true }));
document.querySelector('#feed-sort').addEventListener('change', event => {
  state.sort = event.target.value;
  state.feedVersion++;
  state.loadingMore = false;
  state.posts = [];
  state.nextBefore = null;
  loadMoreButton.hidden = true;
  renderDiscussions();
  loadDiscussions();
});
document.querySelector('#settings-button').addEventListener('click', event => {
  settings.hidden = !settings.hidden;
  event.currentTarget.setAttribute('aria-expanded', String(!settings.hidden));
});
document.querySelector('#edit-location-button').addEventListener('click', () => {
  articleTools.hidden = false;
  locationForm.hidden = false;
  document.querySelector('#location-zip').focus();
});
document.querySelector('#buy-tokens-button').addEventListener('click', () => membership.show(state.user, 'token_top_up'));
document.querySelector('#theme-form').addEventListener('submit', async event => {
  event.preventDefault();
  const session = state.session;
  const button = event.currentTarget.querySelector('button');
  button.disabled = true;
  message(settingsMessage, 'Saving your theme...');
  try {
    const { preferences } = await api.profile.setPreferences(themeSelect.value);
    if (session !== state.session) return;
    applyTheme(preferences.color_theme);
    message(settingsMessage, 'Theme saved to your account.', 'success');
  } catch (error) {
    if (session === state.session) message(settingsMessage, errorText(error), 'error');
  } finally {
    button.disabled = false;
  }
});

async function openLinkedDiscussion() {
  if (!canReadDiscussions()) return;
  const match = /^#post=([1-9]\d*)$/.exec(location.hash);
  if (!match) return;
  try {
    await openDiscussion(match[1]);
  } catch (error) {
    message(discussionStatus, errorText(error), 'error');
  }
}
window.addEventListener('hashchange', openLinkedDiscussion);
const entry = new URLSearchParams(location.search);
if (entry.has('membership') || entry.has('checkout') || entry.has('identity') ||
    location.hash === '#account-home') {
  openAuthForm('login');
  document.querySelector('#account-home').scrollIntoView({ block: 'start' });
  if (entry.has('checkout')) message(authMessage, 'Sign in with the purchasing account to verify or resume your payment.');
  else if (entry.has('identity')) message(authMessage, 'Sign in to check verification and continue account setup.');
}
