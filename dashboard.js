// -----------------------------------------------------------
// SETUP
// -----------------------------------------------------------

const API_BASE = 'https://taskbuddy-backend-rdyo.onrender.com';
const token = localStorage.getItem('taskbuddy_token');

// If there's no token at all, this person was never logged in —
// send them straight to the login page instead of showing an
// empty, broken-looking dashboard.
if (!token) {
  window.location.href = 'login.html';
}

// -----------------------------------------------------------
// A single helper for every API call this page makes
// -----------------------------------------------------------
// Every request to the backend needs the same Authorization
// header attached. Rather than repeating that everywhere, every
// fetch on this page goes through this one function instead.

async function apiFetch(path, options = {}) {
  const response = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      ...(options.headers || {}),
    },
  });

  if (response.status === 401) {
    // The token is missing, invalid, or expired. There's nothing
    // useful this page can do at that point — send them to log in
    // again rather than showing broken, half-loaded data.
    localStorage.removeItem('taskbuddy_token');
    localStorage.removeItem('taskbuddy_user');
    window.location.href = 'login.html';
    return null;
  }

  const data = await response.json().catch(() => ({}));
  return { ok: response.ok, data };
}

// -----------------------------------------------------------
// LOAD THE LOGGED-IN USER'S NAME (for the "Welcome back" line)
// -----------------------------------------------------------

async function loadUser() {
  const result = await apiFetch('/api/me');
  if (result && result.ok) {
    document.getElementById('userName').textContent = result.data.name;
  }
}

// -----------------------------------------------------------
// GROUPS: load, render, and the "create group" form
// -----------------------------------------------------------

async function loadGroups() {
  const result = await apiFetch('/api/groups');
  if (!result || !result.ok) return;

  renderGroupList(result.data);
  populateGroupDropdown(result.data);
}

function renderGroupList(groups) {
  const list = document.getElementById('groupList');
  list.innerHTML = '';

  if (groups.length === 0) {
    const empty = document.createElement('li');
    empty.className = 'group-empty';
    empty.textContent = "You're not in any groups yet.";
    list.appendChild(empty);
    return;
  }

  for (const group of groups) {
    const item = document.createElement('li');
    item.className = 'group-item';

    const name = document.createElement('span');
    name.className = 'group-item-name';
    name.textContent = `${group.name} (${group.members.length})`;

    const inviteForm = document.createElement('form');
    inviteForm.className = 'mini-form';

    const emailInput = document.createElement('input');
    emailInput.type = 'email';
    emailInput.placeholder = 'Invite by email';
    emailInput.required = true;

    const inviteBtn = document.createElement('button');
    inviteBtn.type = 'submit';
    inviteBtn.className = 'mini-btn';
    inviteBtn.textContent = '+ Invite';

    inviteForm.appendChild(emailInput);
    inviteForm.appendChild(inviteBtn);

    inviteForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      const result = await apiFetch(`/api/groups/${group.id}/invite`, {
        method: 'POST',
        body: JSON.stringify({ email: emailInput.value }),
      });

      if (result && !result.ok) {
        alert(result.data.error || 'Could not send that invite.');
        return;
      }

      emailInput.value = '';
      loadGroups(); // refresh so the new member count shows up
    });

    item.appendChild(name);
    item.appendChild(inviteForm);
    list.appendChild(item);
  }
}

function populateGroupDropdown(groups) {
  const dropdown = document.getElementById('taskGroup');
  // Keep the first "Personal" option, remove any old group options
  // before re-adding the current list (this runs every time groups
  // reload, so without this we'd get duplicates piling up).
  dropdown.innerHTML = '<option value="">Personal (just me)</option>';

  for (const group of groups) {
    const option = document.createElement('option');
    option.value = group.id;
    option.textContent = group.name;
    dropdown.appendChild(option);
  }
}

document.getElementById('createGroupForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const nameInput = document.getElementById('newGroupName');

  const result = await apiFetch('/api/groups', {
    method: 'POST',
    body: JSON.stringify({ name: nameInput.value }),
  });

  if (result && !result.ok) {
    alert(result.data.error || 'Could not create that group.');
    return;
  }

  nameInput.value = '';
  loadGroups();
});

// -----------------------------------------------------------
// TASKS: load, render, create, toggle status, delete
// -----------------------------------------------------------

async function loadTasks() {
  const errorBox = document.getElementById('taskListError');
  errorBox.style.display = 'none';

  const result = await apiFetch('/api/tasks');
  if (!result) return;

  if (!result.ok) {
    errorBox.textContent = result.data.error || 'Could not load your tasks.';
    errorBox.style.display = 'block';
    return;
  }

  renderTaskList(result.data);
}

function renderTaskList(tasks) {
  const list = document.getElementById('taskList');
  list.innerHTML = '';

  if (tasks.length === 0) {
    const empty = document.createElement('li');
    empty.className = 'task-empty';
    empty.textContent = 'No tasks yet — add one above to get started.';
    list.appendChild(empty);
    return;
  }

  for (const task of tasks) {
    list.appendChild(buildTaskCard(task));
  }
}

function buildTaskCard(task) {
  const card = document.createElement('li');
  card.className = 'task-card';
  if (task.status === 'done') {
    card.classList.add('task-done');
  }

  // Checkbox: toggles between "pending" and "done"
  const checkbox = document.createElement('input');
  checkbox.type = 'checkbox';
  checkbox.className = 'task-checkbox';
  checkbox.checked = task.status === 'done';
  checkbox.addEventListener('change', async () => {
    const newStatus = checkbox.checked ? 'done' : 'pending';
    const result = await apiFetch(`/api/tasks/${task.id}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status: newStatus }),
    });
    if (result && result.ok) {
      card.classList.toggle('task-done', newStatus === 'done');
    }
  });

  // The text content block: title + meta info (due date, priority, group)
  const details = document.createElement('div');
  details.className = 'task-details';

  const title = document.createElement('p');
  title.className = 'task-title';
  title.textContent = task.title;

  const meta = document.createElement('div');
  meta.className = 'task-meta';

  if (task.dueDate) {
    const due = document.createElement('span');
    due.className = 'task-badge task-badge-due';
    due.textContent = new Date(task.dueDate).toLocaleString();
    meta.appendChild(due);
  }

  const priority = document.createElement('span');
  priority.className = `task-badge task-badge-priority-${task.priority}`;
  priority.textContent = task.priority;
  meta.appendChild(priority);

  if (task.groupId) {
    const shared = document.createElement('span');
    shared.className = 'task-badge task-badge-shared';
    shared.innerHTML = '<i class="fa-solid fa-users"></i> Shared';
    meta.appendChild(shared);
  }

  details.appendChild(title);
  details.appendChild(meta);

  // Delete button
  const deleteBtn = document.createElement('button');
  deleteBtn.type = 'button';
  deleteBtn.className = 'task-delete-btn';
  deleteBtn.innerHTML = '<i class="fa-solid fa-trash"></i>';
  deleteBtn.addEventListener('click', async () => {
    const result = await apiFetch(`/api/tasks/${task.id}`, { method: 'DELETE' });
    if (result && result.ok) {
      card.remove();
    } else if (result) {
      alert(result.data.error || 'Could not delete that task.');
    }
  });

  card.appendChild(checkbox);
  card.appendChild(details);
  card.appendChild(deleteBtn);

  return card;
}

document.getElementById('createTaskForm').addEventListener('submit', async (event) => {
  event.preventDefault();

  const title = document.getElementById('taskTitle').value;
  const dueDateInput = document.getElementById('taskDueDate').value;
  const priority = document.getElementById('taskPriority').value;
  const groupId = document.getElementById('taskGroup').value;

  const body = {
    title,
    priority,
    // datetime-local inputs give a value like "2026-08-10T18:00" with
    // no timezone info — new Date() on that assumes your local time,
    // and toISOString() converts it into the UTC format the backend expects.
    dueDate: dueDateInput ? new Date(dueDateInput).toISOString() : null,
    groupId: groupId || null,
  };

  const result = await apiFetch('/api/tasks', {
    method: 'POST',
    body: JSON.stringify(body),
  });

  if (result && !result.ok) {
    alert(result.data.error || 'Could not create that task.');
    return;
  }

  event.target.reset();
  loadTasks();
});

// -----------------------------------------------------------
// LOGOUT
// -----------------------------------------------------------

document.getElementById('logoutLink').addEventListener('click', (event) => {
  event.preventDefault();
  localStorage.removeItem('taskbuddy_token');
  localStorage.removeItem('taskbuddy_user');
  window.location.href = 'login.html';
});

// -----------------------------------------------------------
// KICK EVERYTHING OFF
// -----------------------------------------------------------

loadUser();
loadGroups();
loadTasks();
