// -----------------------------------------------------------
// SETUP
// -----------------------------------------------------------

const API_BASE = 'https://taskbuddy-backend-rdyo.onrender.com';
const token = localStorage.getItem('taskbuddy_token');

if (!token) {
  window.location.href = 'login.html';
}

// Shared state, filled in as data loads, reused across all three tabs
let currentUserId = null;
let allTasks = [];
let allGroups = [];
let calendarViewDate = new Date(); // tracks which month the calendar tab is showing
let selectedGroupId = null;

// -----------------------------------------------------------
// A single helper for every API call this page makes
// -----------------------------------------------------------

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
    localStorage.removeItem('taskbuddy_token');
    localStorage.removeItem('taskbuddy_user');
    window.location.href = 'login.html';
    return null;
  }

  const data = await response.json().catch(() => ({}));
  return { ok: response.ok, data };
}

// -----------------------------------------------------------
// TABS
// -----------------------------------------------------------

function setupTabs() {
  const tabButtons = document.querySelectorAll('.tab-btn');
  tabButtons.forEach((button) => {
    button.addEventListener('click', () => {
      tabButtons.forEach((b) => b.classList.remove('active'));
      button.classList.add('active');

      document.querySelectorAll('.tab-panel').forEach((panel) => {
        panel.style.display = 'none';
      });
      document.getElementById(`tab-${button.dataset.tab}`).style.display = 'block';

      // Load fresh data for whichever tab was just opened
      if (button.dataset.tab === 'calendar') {
        renderCalendar();
      } else if (button.dataset.tab === 'groups') {
        renderGroupsTabList();
      }
    });
  });
}

// -----------------------------------------------------------
// DARK MODE
// -----------------------------------------------------------

function setupThemeToggle() {
  const toggleBtn = document.getElementById('themeToggle');
  const savedTheme = localStorage.getItem('taskbuddy_theme') || 'light';
  applyTheme(savedTheme);

  toggleBtn.addEventListener('click', () => {
    const current = document.documentElement.getAttribute('data-theme');
    applyTheme(current === 'dark' ? 'light' : 'dark');
  });
}

function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  localStorage.setItem('taskbuddy_theme', theme);
  document.getElementById('themeToggle').textContent = theme === 'dark' ? '☀️' : '🌙';
}

// -----------------------------------------------------------
// LOAD THE LOGGED-IN USER
// -----------------------------------------------------------

async function loadUser() {
  const result = await apiFetch('/api/me');
  if (result && result.ok) {
    currentUserId = result.data.id;
    document.getElementById('userName').textContent = result.data.name;
  }
}

// -----------------------------------------------------------
// TASKS: load, sort, and render (Home tab)
// -----------------------------------------------------------

function priorityRank(priority) {
  return { high: 3, medium: 2, low: 1 }[priority] || 0;
}

// Sorting rule: uncompleted tasks always come before completed ones.
// Within the uncompleted group: closer due dates first, then higher
// priority breaks ties. Undated tasks sort after dated ones.
function compareTasks(a, b) {
  const aDone = a.status === 'done';
  const bDone = b.status === 'done';
  if (aDone !== bDone) {
    return aDone ? 1 : -1; // completed tasks always sink to the bottom
  }

  const aHasDate = Boolean(a.dueDate);
  const bHasDate = Boolean(b.dueDate);

  if (aHasDate && bHasDate) {
    const dateDiff = new Date(a.dueDate) - new Date(b.dueDate);
    if (dateDiff !== 0) return dateDiff;
    return priorityRank(b.priority) - priorityRank(a.priority);
  }

  if (aHasDate && !bHasDate) return -1;
  if (!aHasDate && bHasDate) return 1;

  return priorityRank(b.priority) - priorityRank(a.priority);
}

function isOverdue(task) {
  return task.dueDate && task.status !== 'done' && new Date(task.dueDate) < new Date();
}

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

  allTasks = result.data;
  renderHomeStats();
  renderUpcoming();
  renderTaskList();
}

function renderHomeStats() {
  const uncompleted = allTasks.filter((t) => t.status !== 'done').length;
  const completed = allTasks.filter((t) => t.status === 'done').length;
  document.getElementById('statUncompleted').textContent = uncompleted;
  document.getElementById('statCompleted').textContent = completed;
}

function renderUpcoming() {
  const list = document.getElementById('upcomingList');
  list.innerHTML = '';

  const upcoming = allTasks
    .filter((t) => t.dueDate && t.status !== 'done')
    .sort((a, b) => new Date(a.dueDate) - new Date(b.dueDate))
    .slice(0, 5);

  if (upcoming.length === 0) {
    const empty = document.createElement('li');
    empty.className = 'task-empty';
    empty.textContent = 'Nothing coming up — you\'re all clear.';
    list.appendChild(empty);
    return;
  }

  for (const task of upcoming) {
    const item = document.createElement('li');
    item.className = 'upcoming-item';
    if (isOverdue(task)) item.classList.add('task-overdue-text');

    const title = document.createElement('span');
    title.textContent = task.title;

    const due = document.createElement('span');
    due.className = 'upcoming-date';
    due.textContent = new Date(task.dueDate).toLocaleString();

    item.appendChild(title);
    item.appendChild(due);
    list.appendChild(item);
  }
}

function renderTaskList() {
  const list = document.getElementById('taskList');
  list.innerHTML = '';

  const sortedTasks = [...allTasks].sort(compareTasks);

  if (sortedTasks.length === 0) {
    const empty = document.createElement('li');
    empty.className = 'task-empty';
    empty.textContent = 'No tasks yet — add one above to get started.';
    list.appendChild(empty);
    return;
  }

  for (const task of sortedTasks) {
    list.appendChild(buildTaskCard(task));
  }
}

function buildTaskCard(task) {
  const card = document.createElement('li');
  card.className = 'task-card';
  if (task.status === 'done') card.classList.add('task-done');
  if (isOverdue(task)) card.classList.add('task-overdue');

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
      task.status = newStatus;
      loadTasks(); // reload so sorting (done tasks to the bottom) re-applies
    }
  });

  const details = document.createElement('div');
  details.className = 'task-details';

  const title = document.createElement('p');
  title.className = 'task-title';
  title.textContent = task.title;

  details.appendChild(title);

  if (task.description) {
    const description = document.createElement('p');
    description.className = 'task-description';
    description.textContent = task.description;
    details.appendChild(description);
  }

  const meta = document.createElement('div');
  meta.className = 'task-meta';

  if (task.dueDate) {
    const due = document.createElement('span');
    due.className = 'task-badge task-badge-due';
    if (isOverdue(task)) due.classList.add('task-overdue-text');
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

  details.appendChild(meta);

  const editBtn = document.createElement('button');
  editBtn.type = 'button';
  editBtn.className = 'task-edit-btn';
  editBtn.textContent = '✎';
  editBtn.setAttribute('aria-label', 'Edit task');
  editBtn.addEventListener('click', () => showEditForm(card, task));

  const deleteBtn = document.createElement('button');
  deleteBtn.type = 'button';
  deleteBtn.className = 'task-delete-btn';
  deleteBtn.textContent = '✕';
  deleteBtn.setAttribute('aria-label', 'Delete task');
  deleteBtn.addEventListener('click', async () => {
    const result = await apiFetch(`/api/tasks/${task.id}`, { method: 'DELETE' });
    if (result && result.ok) {
      loadTasks();
    } else if (result) {
      alert(result.data.error || 'Could not delete that task.');
    }
  });

  card.appendChild(checkbox);
  card.appendChild(details);
  card.appendChild(editBtn);
  card.appendChild(deleteBtn);

  return card;
}

function showEditForm(card, task) {
  card.innerHTML = '';
  card.classList.add('task-editing');

  const heading = document.createElement('p');
  heading.className = 'task-edit-heading';
  heading.textContent = 'Editing task';

  const form = document.createElement('form');
  form.className = 'task-edit-form';

  const titleLabel = document.createElement('label');
  titleLabel.textContent = 'Title';
  const titleInput = document.createElement('input');
  titleInput.type = 'text';
  titleInput.value = task.title;
  titleInput.required = true;

  const descriptionLabel = document.createElement('label');
  descriptionLabel.textContent = 'Description';
  const descriptionInput = document.createElement('textarea');
  descriptionInput.className = 'task-description-input';
  descriptionInput.rows = 2;
  descriptionInput.value = task.description || '';

  const row = document.createElement('div');
  row.className = 'task-edit-row';

  const dueWrap = document.createElement('div');
  const dueLabel = document.createElement('label');
  dueLabel.textContent = 'Due date';
  const dueInput = document.createElement('input');
  dueInput.type = 'datetime-local';
  if (task.dueDate) {
    const dueDateObj = new Date(task.dueDate);
    const offsetMs = dueDateObj.getTimezoneOffset() * 60000;
    dueInput.value = new Date(dueDateObj.getTime() - offsetMs).toISOString().slice(0, 16);
  }
  dueWrap.appendChild(dueLabel);
  dueWrap.appendChild(dueInput);

  const priorityWrap = document.createElement('div');
  const priorityLabel = document.createElement('label');
  priorityLabel.textContent = 'Priority';
  const prioritySelect = document.createElement('select');
  for (const level of ['low', 'medium', 'high']) {
    const option = document.createElement('option');
    option.value = level;
    option.textContent = level.charAt(0).toUpperCase() + level.slice(1);
    if (level === task.priority) option.selected = true;
    prioritySelect.appendChild(option);
  }
  priorityWrap.appendChild(priorityLabel);
  priorityWrap.appendChild(prioritySelect);

  row.appendChild(dueWrap);
  row.appendChild(priorityWrap);

  const buttonRow = document.createElement('div');
  buttonRow.className = 'task-edit-buttons';

  const saveBtn = document.createElement('button');
  saveBtn.type = 'submit';
  saveBtn.className = 'task-save-btn';
  saveBtn.textContent = 'Save changes';

  const cancelBtn = document.createElement('button');
  cancelBtn.type = 'button';
  cancelBtn.className = 'task-cancel-btn';
  cancelBtn.textContent = 'Cancel';
  cancelBtn.addEventListener('click', () => loadTasks());

  buttonRow.appendChild(saveBtn);
  buttonRow.appendChild(cancelBtn);

  form.appendChild(titleLabel);
  form.appendChild(titleInput);
  form.appendChild(descriptionLabel);
  form.appendChild(descriptionInput);
  form.appendChild(row);
  form.appendChild(buttonRow);

  form.addEventListener('submit', async (event) => {
    event.preventDefault();

    const result = await apiFetch(`/api/tasks/${task.id}`, {
      method: 'PUT',
      body: JSON.stringify({
        title: titleInput.value,
        description: descriptionInput.value || null,
        priority: prioritySelect.value,
        dueDate: dueInput.value ? new Date(dueInput.value).toISOString() : null,
      }),
    });

    if (result && !result.ok) {
      alert(result.data.error || 'Could not update that task.');
      return;
    }

    loadTasks();
  });

  card.appendChild(heading);
  card.appendChild(form);
}

document.addEventListener('DOMContentLoaded', () => {
  document.getElementById('createTaskForm').addEventListener('submit', async (event) => {
    event.preventDefault();

    const title = document.getElementById('taskTitle').value;
    const description = document.getElementById('taskDescription').value;
    const dueDateInput = document.getElementById('taskDueDate').value;
    const priority = document.getElementById('taskPriority').value;
    const groupId = document.getElementById('taskGroup').value;

    const result = await apiFetch('/api/tasks', {
      method: 'POST',
      body: JSON.stringify({
        title,
        description: description || null,
        priority,
        dueDate: dueDateInput ? new Date(dueDateInput).toISOString() : null,
        groupId: groupId || null,
      }),
    });

    if (result && !result.ok) {
      alert(result.data.error || 'Could not create that task.');
      return;
    }

    event.target.reset();
    loadTasks();
  });
});

// -----------------------------------------------------------
// CALENDAR TAB
// -----------------------------------------------------------

function formatDateKey(date) {
  // Local YYYY-MM-DD, matching the format the backend groups by
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

async function renderCalendar() {
  const year = calendarViewDate.getFullYear();
  const month = calendarViewDate.getMonth(); // 0-indexed

  const monthLabel = calendarViewDate.toLocaleString('default', {
    month: 'long',
    year: 'numeric',
  });
  document.getElementById('calendarMonthLabel').textContent = monthLabel;

  const firstOfMonth = new Date(year, month, 1);
  const lastOfMonth = new Date(year, month + 1, 0);

  const startStr = formatDateKey(firstOfMonth);
  const endStr = formatDateKey(lastOfMonth);

  const result = await apiFetch(`/api/calendar?start=${startStr}&end=${endStr}`);
  const tasksByDate = result && result.ok ? result.data : {};

  const grid = document.getElementById('calendarGrid');
  grid.innerHTML = '';

  // Empty leading cells so the 1st lands on the correct weekday
  const leadingBlanks = firstOfMonth.getDay();
  for (let i = 0; i < leadingBlanks; i++) {
    const blank = document.createElement('div');
    blank.className = 'calendar-cell calendar-cell-blank';
    grid.appendChild(blank);
  }

  const today = formatDateKey(new Date());

  for (let day = 1; day <= lastOfMonth.getDate(); day++) {
    const cellDate = new Date(year, month, day);
    const dateKey = formatDateKey(cellDate);
    const dayTasks = tasksByDate[dateKey] || [];

    const cell = document.createElement('div');
    cell.className = 'calendar-cell';
    if (dateKey === today) cell.classList.add('calendar-cell-today');

    const dayNumber = document.createElement('span');
    dayNumber.className = 'calendar-day-number';
    dayNumber.textContent = day;
    cell.appendChild(dayNumber);

    const visibleTasks = dayTasks.slice(0, 2);
    for (const task of visibleTasks) {
      const taskChip = document.createElement('span');
      taskChip.className = 'calendar-task-chip';
      if (task.status === 'done') taskChip.classList.add('calendar-task-chip-done');
      taskChip.textContent = task.title;
      cell.appendChild(taskChip);
    }

    if (dayTasks.length > visibleTasks.length) {
      const more = document.createElement('span');
      more.className = 'calendar-task-more';
      more.textContent = `+${dayTasks.length - visibleTasks.length} more`;
      cell.appendChild(more);
    }

    grid.appendChild(cell);
  }
}

function setupCalendarNav() {
  document.getElementById('prevMonthBtn').addEventListener('click', () => {
    calendarViewDate.setMonth(calendarViewDate.getMonth() - 1);
    renderCalendar();
  });
  document.getElementById('nextMonthBtn').addEventListener('click', () => {
    calendarViewDate.setMonth(calendarViewDate.getMonth() + 1);
    renderCalendar();
  });
}

// -----------------------------------------------------------
// GROUPS TAB
// -----------------------------------------------------------

async function loadGroups() {
  const result = await apiFetch('/api/groups');
  if (!result || !result.ok) return;

  allGroups = result.data;
  populateGroupDropdown(allGroups);
}

function populateGroupDropdown(groups) {
  const dropdown = document.getElementById('taskGroup');
  dropdown.innerHTML = '<option value="">Personal (just me)</option>';
  for (const group of groups) {
    const option = document.createElement('option');
    option.value = group.id;
    option.textContent = group.name;
    dropdown.appendChild(option);
  }
}

function renderGroupsTabList() {
  const list = document.getElementById('groupsTabList');
  list.innerHTML = '';

  if (allGroups.length === 0) {
    const empty = document.createElement('li');
    empty.className = 'group-empty';
    empty.textContent = "You're not in any groups yet.";
    list.appendChild(empty);
    return;
  }

  for (const group of allGroups) {
    const item = document.createElement('li');
    item.className = 'group-select-item';
    if (group.id === selectedGroupId) item.classList.add('group-select-item-active');

    item.textContent = `${group.name} (${group.members.length})`;
    item.addEventListener('click', () => {
      selectedGroupId = group.id;
      renderGroupsTabList(); // re-render so the highlighted selection updates
      renderGroupDetail(group);
    });

    list.appendChild(item);
  }
}

function renderGroupDetail(group) {
  const panel = document.getElementById('groupDetailCard');
  panel.innerHTML = '';

  const isOwner = group.ownerId === currentUserId;

  const headingRow = document.createElement('div');
  headingRow.className = 'group-detail-heading-row';

  const heading = document.createElement('h3');
  heading.textContent = group.name;
  headingRow.appendChild(heading);

  if (isOwner) {
    // Only the owner can disband the whole group.
    const deleteGroupBtn = document.createElement('button');
    deleteGroupBtn.type = 'button';
    deleteGroupBtn.className = 'group-danger-btn';
    deleteGroupBtn.textContent = 'Delete Group';
    deleteGroupBtn.addEventListener('click', async () => {
      if (!confirm(`Delete "${group.name}" permanently? This cannot be undone.`)) return;

      const result = await apiFetch(`/api/groups/${group.id}`, { method: 'DELETE' });

      if (result && !result.ok) {
        alert(
          result.data.error ||
            'Could not delete that group. If it still has tasks in it, remove or reassign those first.'
        );
        return;
      }

      selectedGroupId = null;
      await loadGroups();
      renderGroupsTabList();
      document.getElementById('groupDetailCard').innerHTML =
        '<p class="task-empty">Select a group to view its members and tasks.</p>';
    });
    headingRow.appendChild(deleteGroupBtn);
  } else {
    // A regular member can leave, but can't delete the group itself.
    const leaveBtn = document.createElement('button');
    leaveBtn.type = 'button';
    leaveBtn.className = 'group-danger-btn';
    leaveBtn.textContent = 'Leave Group';
    leaveBtn.addEventListener('click', async () => {
      if (!confirm(`Leave "${group.name}"?`)) return;

      const result = await apiFetch(`/api/groups/${group.id}/members/${currentUserId}`, {
        method: 'DELETE',
      });

      if (result && !result.ok) {
        alert(result.data.error || 'Could not leave that group.');
        return;
      }

      selectedGroupId = null;
      await loadGroups();
      renderGroupsTabList();
      document.getElementById('groupDetailCard').innerHTML =
        '<p class="task-empty">Select a group to view its members and tasks.</p>';
    });
    headingRow.appendChild(leaveBtn);
  }

  panel.appendChild(headingRow);

  // --- Members ---
  const membersHeading = document.createElement('p');
  membersHeading.className = 'group-detail-subheading';
  membersHeading.textContent = 'Members';
  panel.appendChild(membersHeading);

  const memberList = document.createElement('ul');
  memberList.className = 'group-member-list';

  for (const membership of group.members) {
    const item = document.createElement('li');
    item.className = 'group-detail-member';

    const name = document.createElement('span');
    name.textContent =
      membership.role === 'owner'
        ? `${membership.user.name} (owner)`
        : membership.user.name;
    item.appendChild(name);

    // Only the group's owner can remove people, and never the owner themself
    if (isOwner && membership.userId !== group.ownerId) {
      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'group-member-remove-btn';
      removeBtn.textContent = '✕';
      removeBtn.setAttribute('aria-label', `Remove ${membership.user.name}`);
      removeBtn.addEventListener('click', async () => {
        if (!confirm(`Remove ${membership.user.name} from ${group.name}?`)) return;

        const result = await apiFetch(`/api/groups/${group.id}/members/${membership.userId}`, {
          method: 'DELETE',
        });

        if (result && !result.ok) {
          alert(result.data.error || 'Could not remove that member.');
          return;
        }

        await loadGroups();
        const refreshedGroup = allGroups.find((g) => g.id === group.id);
        renderGroupsTabList();
        if (refreshedGroup) renderGroupDetail(refreshedGroup);
      });
      item.appendChild(removeBtn);
    }

    memberList.appendChild(item);
  }
  panel.appendChild(memberList);

  // --- Invite form (owner only) ---
  if (isOwner) {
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

      await loadGroups();
      const refreshedGroup = allGroups.find((g) => g.id === group.id);
      renderGroupsTabList();
      if (refreshedGroup) renderGroupDetail(refreshedGroup);
    });

    panel.appendChild(inviteForm);
  }

  // --- This group's tasks ---
  const tasksHeading = document.createElement('p');
  tasksHeading.className = 'group-detail-subheading';
  tasksHeading.textContent = 'Shared Tasks';
  panel.appendChild(tasksHeading);

  const groupTasks = allTasks.filter((t) => t.groupId === group.id);
  const groupTaskList = document.createElement('ul');
  groupTaskList.className = 'task-list';

  if (groupTasks.length === 0) {
    const empty = document.createElement('li');
    empty.className = 'task-empty';
    empty.textContent = 'No shared tasks in this group yet.';
    groupTaskList.appendChild(empty);
  } else {
    for (const task of [...groupTasks].sort(compareTasks)) {
      groupTaskList.appendChild(buildTaskCard(task));
    }
  }
  panel.appendChild(groupTaskList);
}

document.addEventListener('DOMContentLoaded', () => {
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
    await loadGroups();
    renderGroupsTabList();
  });
});

// -----------------------------------------------------------
// LOGOUT
// -----------------------------------------------------------

document.addEventListener('DOMContentLoaded', () => {
  document.getElementById('logoutLink').addEventListener('click', (event) => {
    event.preventDefault();
    localStorage.removeItem('taskbuddy_token');
    localStorage.removeItem('taskbuddy_user');
    window.location.href = 'login.html';
  });
});

// -----------------------------------------------------------
// KICK EVERYTHING OFF
// -----------------------------------------------------------

document.addEventListener('DOMContentLoaded', async () => {
  setupTabs();
  setupThemeToggle();
  setupCalendarNav();

  await loadUser();
  await loadGroups();
  await loadTasks();
});
