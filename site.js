import { ApiError, createApiClient } from './api-client.mjs';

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
const discussionStatus = document.querySelector('#discussion-status');
const loadMoreButton = document.querySelector('#load-more-discussions');
const signInButton = document.querySelector('#sign-in-button');
const registerButton = document.querySelector('#register-button');
const signOutButton = document.querySelector('#sign-out-button');
const state = { authMode: 'login', user: null, posts: [], nextBefore: null, loadingMore: false };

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
  const signedIn = Boolean(state.user);
  signInButton.hidden = signedIn;
  registerButton.hidden = signedIn;
  signOutButton.hidden = !signedIn;
  authForm.hidden = true;
  if (!signedIn) {
    accountStatus.textContent = 'You’re browsing as a guest. Sign in to comment.';
  } else {
    const membership = state.user.membership_active
      ? 'Active membership'
      : 'Active membership required to comment';
    accountStatus.textContent = `Signed in as ${state.user.username}. ${membership}.`;
  }
  renderDiscussions();
}

async function submitAuth(event) {
  event.preventDefault();
  const data = new FormData(authForm);
  const credentials = {
    email: String(data.get('email')).trim(),
    password: String(data.get('password'))
  };
  if (state.authMode === 'register') credentials.username = String(data.get('username')).trim();
  authSubmit.disabled = true;
  message(authMessage, state.authMode === 'register' ? 'Creating your account…' : 'Signing in…');
  try {
    const result = state.authMode === 'register'
      ? await api.auth.register(credentials)
      : await api.auth.login(credentials);
    api.setToken(result.token);
    state.user = result.user;
    updateAccount();
    message(accountStatus, `Signed in as ${state.user.username}.`, 'success');
  } catch (error) {
    message(authMessage, errorText(error), 'error');
  } finally {
    authSubmit.disabled = false;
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
  return item;
}

async function loadComments(postId, commentsArea, { append = false, after } = {}) {
  const status = commentsArea.querySelector('.comment-status');
  message(status, 'Loading comments…');
  try {
    const result = await api.posts.comments(postId, { after });
    const list = commentsArea.querySelector('.comment-list');
    if (!append) list.replaceChildren();
    if (!result.comments.length && !append) {
      list.append(element('p', 'empty-comments', 'No comments yet. Start the conversation.'));
    } else {
      for (const comment of result.comments) list.append(renderComment(comment));
    }
    commentsArea.dataset.nextAfter = result.next_after || '';
    const more = commentsArea.querySelector('.load-more-comments');
    more.hidden = !result.next_after;
    message(status, '');
  } catch (error) {
    message(status, errorText(error), 'error');
  }
}

function addCommentForm(postId, commentsArea) {
  if (!state.user) {
    commentsArea.append(element('p', 'membership-gate', 'Sign in to join this discussion.'));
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
  const label = element('label', '', 'Add your perspective');
  const input = element('textarea');
  input.name = 'content';
  input.rows = 3;
  input.maxLength = 5000;
  input.required = true;
  input.placeholder = 'Keep it thoughtful and on topic.';
  label.append(input);
  const actions = element('div', 'comment-form-actions');
  const submit = element('button', 'button button-light', 'Post comment');
  submit.type = 'submit';
  actions.append(submit, element('span', 'comment-cost', 'A top-level comment costs 2 tokens.'));
  const status = element('p', 'form-message');
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  form.append(label, actions, status);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    submit.disabled = true;
    message(status, 'Posting comment…');
    try {
      await api.comments.create(
        { post_id: postId, content: input.value.trim() },
        crypto.randomUUID()
      );
      input.value = '';
      await loadComments(postId, commentsArea);
      message(status, 'Comment posted.', 'success');
    } catch (error) {
      message(status, errorText(error), 'error');
    } finally {
      submit.disabled = false;
    }
  });
  commentsArea.append(form);
}

function discussionCard(post) {
  const card = element('article', 'discussion-card');
  const header = element('div', 'discussion-card-header');
  const meta = element('p', 'discussion-byline');
  meta.append(document.createTextNode(`Shared by ${post.user.username}`));
  const date = formatDate(post.created_at);
  if (date) meta.append(document.createTextNode(` · ${date}`));
  const link = element('a', 'source-link', post.source_url);
  link.href = post.source_url;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.setAttribute('aria-label', `Open source article shared by ${post.user.username}`);
  const commentsButton = element('button', 'text-button discussion-toggle', 'View discussion');
  commentsButton.type = 'button';
  commentsButton.setAttribute('aria-expanded', 'false');
  const commentsArea = element('div', 'comments-area');
  commentsArea.hidden = true;
  commentsArea.append(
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
  header.append(meta, link);
  card.append(header, commentsButton, commentsArea);
  return card;
}

function renderDiscussions() {
  discussionList.replaceChildren(...state.posts.map(discussionCard));
}

async function loadDiscussions({ append = false } = {}) {
  const button = loadMoreButton;
  if (state.loadingMore) return;
  state.loadingMore = true;
  button.disabled = true;
  message(discussionStatus, append ? 'Loading more discussions…' : 'Loading discussions…');
  try {
    const result = await api.posts.list(append && state.nextBefore ? { before: state.nextBefore } : {});
    state.posts = append ? [...state.posts, ...result.posts] : result.posts;
    state.nextBefore = result.next_before;
    renderDiscussions();
    button.hidden = !state.nextBefore;
    message(discussionStatus, state.posts.length
      ? `${state.posts.length} discussion${state.posts.length === 1 ? '' : 's'} loaded.`
      : 'No public discussions yet.');
  } catch (error) {
    message(discussionStatus, `Could not load discussions: ${errorText(error)}`, 'error');
  } finally {
    state.loadingMore = false;
    button.disabled = false;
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
document.querySelector('#refresh-discussions').addEventListener('click', () => loadDiscussions());
loadMoreButton.addEventListener('click', () => loadDiscussions({ append: true }));

loadDiscussions();
