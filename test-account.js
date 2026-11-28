'use strict';

(() => {
  const allowedHosts = new Set(['localhost', '127.0.0.1']);
  const localPage = location.protocol === 'http:' && allowedHosts.has(location.hostname);
  const byId = id => document.getElementById(id);
  if (!localPage) {
    byId('environment-error').hidden = false;
    return;
  }

  const api = 'http://127.0.0.1:3000';
  const message = byId('message');
  const forms = byId('auth-forms');
  const dashboard = byId('dashboard');
  const discussions = byId('discussions');
  const login = byId('login-form');
  const register = byId('register-form');
  let token = null;
  let user = null;
  let busy = false;
  let selectedPost = null;
  let articleCursor = null;
  let commentCursor = null;
  let commentAttempt = null;

  byId('account-app').hidden = false;

  function showMessage(text, isError = false) {
    message.textContent = text;
    message.classList.toggle('error', isError);
    message.hidden = !text;
  }

  function setBusy(value) {
    busy = value;
    document.querySelectorAll('#account-app button').forEach(button => { button.disabled = value; });
  }

  function signOut() {
    token = null;
    user = null;
    login.reset();
    register.reset();
    dashboard.hidden = true;
    discussions.hidden = true;
    byId('thread').hidden = true;
    selectedPost = null;
    commentAttempt = null;
    forms.hidden = false;
  }

  async function request(path, options = {}) {
    let response;
    try {
      response = await fetch(api + path, options);
    } catch {
      throw new Error('Cannot reach the local API. Start the test API on 127.0.0.1:3000 and try again.');
    }
    let body;
    try {
      body = await response.json();
    } catch {
      throw new Error(`The API returned an invalid response (HTTP ${response.status}).`);
    }
    if (!response.ok) {
      const error = new Error(typeof body.error === 'string' ? body.error : `API request failed (HTTP ${response.status}).`);
      error.status = response.status;
      error.details = body;
      throw error;
    }
    return body;
  }

  async function refresh() {
    const wallet = await request('/api/wallet/balance', { headers: { Authorization: `Bearer ${token}` } });
    if (typeof wallet.token_balance !== 'string' || typeof wallet.membership?.membership_active !== 'boolean') {
      throw new Error('The API returned an unexpected wallet response.');
    }
    byId('username').textContent = user.username;
    byId('email').textContent = user.email;
    byId('balance').textContent = wallet.token_balance;
    byId('membership').textContent = wallet.membership.membership_active ? 'Active' : 'Not active';
    forms.hidden = true;
    dashboard.hidden = false;
    discussions.hidden = false;
  }

  function authHeaders() {
    return { Authorization: `Bearer ${token}` };
  }

  async function loadArticles(append = false) {
    const data = await request(`/api/posts${append && articleCursor ? `?before=${articleCursor}` : ''}`);
    if (!Array.isArray(data.posts)) throw new Error('The API returned an unexpected article list.');
    const list = byId('article-list');
    if (!append) list.replaceChildren();
    for (const post of data.posts) {
      const item = document.createElement('div');
      item.className = 'article-item';
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'button button-outline';
      button.textContent = post.source_url;
      button.addEventListener('click', () => selectArticle(post.post_id));
      item.append(button);
      list.append(item);
    }
    articleCursor = data.next_before;
    byId('more-articles').hidden = !articleCursor;
    if (!append && data.posts.length === 0) list.textContent = 'No articles yet.';
  }

  async function selectArticle(id) {
    if (busy) return;
    setBusy(true);
    showMessage('');
    selectedPost = id;
    commentAttempt = null;
    byId('comment-form').reset();
    byId('thread').hidden = true;
    try {
      await loadComments();
    } catch (error) {
      showMessage(error.message, true);
    } finally {
      setBusy(false);
    }
  }

  async function loadComments(append = false) {
    const data = await request(`/api/posts/${encodeURIComponent(selectedPost)}/comments${append && commentCursor ? `?after=${commentCursor}` : ''}`);
    if (!Array.isArray(data.comments)) throw new Error('The API returned an unexpected discussion.');
    const source = new URL(data.post.source_url);
    if (!['http:', 'https:'].includes(source.protocol)) throw new Error('The API returned an invalid source URL.');
    const sourceLink = byId('thread-url');
    sourceLink.href = source.href;
    sourceLink.textContent = source.href;
    const list = byId('comment-list');
    if (!append) list.replaceChildren();
    for (const comment of data.comments) {
      const item = document.createElement('div');
      item.className = 'comment-item';
      const author = document.createElement('small');
      author.textContent = `${comment.user.username}${comment.parent_comment_id ? ` · reply to #${comment.parent_comment_id}` : ''}`;
      const content = document.createElement('p');
      content.textContent = comment.content;
      item.append(author, content);
      list.append(item);
    }
    commentCursor = data.next_after;
    byId('more-comments').hidden = !commentCursor;
    if (!append && data.comments.length === 0) list.textContent = 'No comments yet.';
    byId('thread').hidden = false;
  }

  async function authenticate(event, form, path) {
    event.preventDefault();
    if (busy) return;
    const data = Object.fromEntries(new FormData(form));
    if (new TextEncoder().encode(data.password).length > 72) {
      showMessage('Password must be at most 72 UTF-8 bytes.', true);
      return;
    }
    setBusy(true);
    showMessage('');
    let accountCreated = false;
    try {
      const result = await request(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data)
      });
      if (typeof result.token !== 'string' || typeof result.user?.username !== 'string' || typeof result.user?.email !== 'string') {
        throw new Error('The API returned an unexpected account response.');
      }
      token = result.token;
      user = result.user;
      accountCreated = path === '/api/auth/register';
      form.reset();
      await refresh();
      showMessage('Connected to the local test API.');
    } catch (error) {
      signOut();
      showMessage(accountCreated
        ? `Account created, but the wallet could not be loaded. Sign in to try again. ${error.message}`
        : error.message, true);
    } finally {
      setBusy(false);
    }
    if (token) {
      try {
        await loadArticles();
      } catch (error) {
        showMessage(`Signed in, but articles could not be loaded. ${error.message}`, true);
      }
    }
  }

  login.addEventListener('submit', event => authenticate(event, login, '/api/auth/login'));
  register.addEventListener('submit', event => authenticate(event, register, '/api/auth/register'));
  byId('refresh').addEventListener('click', async () => {
    if (busy) return;
    setBusy(true);
    showMessage('');
    try {
      await refresh();
      showMessage('Balance refreshed.');
    } catch (error) {
      if (error.status === 401) signOut();
      showMessage(error.message, true);
    } finally {
      setBusy(false);
    }
  });
  byId('logout').addEventListener('click', () => {
    signOut();
    showMessage('Signed out.');
  });

  byId('article-form').addEventListener('submit', async event => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    showMessage('');
    let created = false;
    try {
      const data = await request('/api/posts', { method: 'POST',
        headers: { ...authHeaders(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ source_url: byId('article-url').value }) });
      created = true;
      byId('article-form').reset();
      await loadArticles();
      selectedPost = data.post.post_id;
      await loadComments();
      await refresh();
      showMessage('Article added.');
    } catch (error) {
      if (error.status === 401) signOut();
      showMessage(created ? `Article added, but the display could not be refreshed. ${error.message}` : error.details?.existing_post_id
        ? `This article already exists. Find it in the article list (ID ${error.details.existing_post_id}).`
        : error.message, true);
    } finally {
      setBusy(false);
    }
  });

  byId('comment-form').addEventListener('submit', async event => {
    event.preventDefault();
    if (busy || !selectedPost) return;
    const body = JSON.stringify({ content: byId('comment-content').value, post_id: selectedPost });
    if (!commentAttempt || commentAttempt.body !== body) commentAttempt = { body, key: crypto.randomUUID() };
    setBusy(true);
    showMessage('');
    let posted = false;
    try {
      await request('/api/comments', { method: 'POST',
        headers: { ...authHeaders(), 'Content-Type': 'application/json', 'Idempotency-Key': commentAttempt.key },
        body });
      posted = true;
      commentAttempt = null;
      byId('comment-form').reset();
      await loadComments();
      await refresh();
      showMessage('Comment posted.');
    } catch (error) {
      if (error.status === 401) signOut();
      showMessage(posted ? `Comment posted, but the display could not be refreshed. ${error.message}` : error.message, true);
    } finally {
      setBusy(false);
    }
  });
  byId('more-articles').addEventListener('click', async () => {
    if (busy) return;
    setBusy(true);
    try { await loadArticles(true); } catch (error) { showMessage(error.message, true); } finally { setBusy(false); }
  });
  byId('more-comments').addEventListener('click', async () => {
    if (busy) return;
    setBusy(true);
    try { await loadComments(true); } catch (error) { showMessage(error.message, true); } finally { setBusy(false); }
  });
})();
