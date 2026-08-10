// -----------------------------------------------------------
// SETUP
// -----------------------------------------------------------

const API_BASE = "https://taskbuddy-backend-rdyo.onrender.com";
const token = localStorage.getItem("taskbuddy_token");

// If there's no token at all, this person was never logged in —
// send them straight to the login page instead of showing an
// empty, broken-looking dashboard.
if (!token) {
  window.location.href = "login.html";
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
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
      ...(options.headers || {}),
    },
  });

  if (response.status === 401) {
    // The token is missing, invalid, or expired. There's nothing
    // useful this page can do at that point — send them to log in
    // again rather than showing broken, half-loaded data.
    localStorage.removeItem("taskbuddy_token");
    localStorage.removeItem("taskbuddy_user");
    window.location.href = "login.html";
    return null;
  }

  const data = await response.json().catch(() => ({}));
  return { ok: response.ok, data };
}

// -----------------------------------------------------------
// LOAD THE LOGGED-IN USER'S NAME (for the "Welcome back" line)
// -----------------------------------------------------------

async function loadUser() {
  const result = await apiFetch("/api/me");
  if (result && result.ok) {
    document.getElementById("userName").textContent = result.data.name;
  }
}

// -----------------------------------------------------------
// GROUPS: load, render, and the "create group" form
// -----------------------------------------------------------

async function loadGroups() {
  const result = await apiFetch("/api/groups");
  if (!result || !result.ok) return;

  renderGroupList(result.data);
  populateGroupDropdown(result.data);
}

function renderGroupList(groups) {
  const list = document.getElementById("groupList");
  list.innerHTML = "";

  if (groups.length === 0) {
    const empty = document.createElement("li");
    empty.className = "group-empty";
    empty.textContent = "You're not in any groups yet.";
    list.appendChild(empty);
    return;
  }

  for (const group of groups) {
    const item = document.createElement("li");
    item.className = "group-item";

    const name = document.createElement("span");
    name.className = "group-item-name";
    name.textContent = `${group.name} (${group.members.length})`;

    const memberList = document.createElement("ul");
    memberList.className = "group-member-list";
    for (const membership of group.members) {
      const memberItem = document.createElement("li");
      memberItem.textContent =
        membership.role === "owner"
          ? `${membership.user.name} (owner)`
          : membership.user.name;
      memberList.appendChild(memberItem);
    }

    const inviteForm = document.createElement("form");
    inviteForm.className = "mini-form";

    const emailInput = document.createElement("input");
    emailInput.type = "email";
    emailInput.placeholder = "Invite by email";
    emailInput.required = true;

    const inviteBtn = document.createElement("button");
    inviteBtn.type = "submit";
    inviteBtn.className = "mini-btn";
    inviteBtn.textContent = "+ Invite";

    inviteForm.appendChild(emailInput);
    inviteForm.appendChild(inviteBtn);

    inviteForm.addEventListener("submit", async (event) => {
      event.preventDefault();
      const result = await apiFetch(`/api/groups/${group.id}/invite`, {
        method: "POST",
        body: JSON.stringify({ email: emailInput.value }),
      });

      if (result && !result.ok) {
        alert(result.data.error || "Could not send that invite.");
        return;
      }

      emailInput.value = "";
      loadGroups(); // refresh so the new member count shows up
    });

    item.appendChild(name);
    item.appendChild(memberList);
    item.appendChild(inviteForm);
    list.appendChild(item);
  }
}

function populateGroupDropdown(groups) {
  const dropdown = document.getElementById("taskGroup");
  // Keep the first "Personal" option, remove any old group options
  // before re-adding the current list (this runs every time groups
  // reload, so without this we'd get duplicates piling up).
  dropdown.innerHTML = '<option value="">Personal (just me)</option>';

  for (const group of groups) {
    const option = document.createElement("option");
    option.value = group.id;
    option.textContent = group.name;
    dropdown.appendChild(option);
  }
}

document
  .getElementById("createGroupForm")
  .addEventListener("submit", async (event) => {
    event.preventDefault();
    const nameInput = document.getElementById("newGroupName");

    const result = await apiFetch("/api/groups", {
      method: "POST",
      body: JSON.stringify({ name: nameInput.value }),
    });

    if (result && !result.ok) {
      alert(result.data.error || "Could not create that group.");
      return;
    }

    nameInput.value = "";
    loadGroups();
  });

// -----------------------------------------------------------
// TASKS: load, render, create, toggle status, delete
// -----------------------------------------------------------

async function loadTasks() {
  const errorBox = document.getElementById("taskListError");
  errorBox.style.display = "none";

  const result = await apiFetch("/api/tasks");
  if (!result) return;

  if (!result.ok) {
    errorBox.textContent = result.data.error || "Could not load your tasks.";
    errorBox.style.display = "block";
    return;
  }

  renderTaskList(result.data);
}

// -----------------------------------------------------------
// SORTING: closer due dates first; for a tie (or no due date),
// higher priority first. Tasks with no due date at all sort
// after every dated task, since they have no deadline urgency.
// -----------------------------------------------------------

function priorityRank(priority) {
  return { high: 3, medium: 2, low: 1 }[priority] || 0;
}

function compareTasks(a, b) {
  const aHasDate = Boolean(a.dueDate);
  const bHasDate = Boolean(b.dueDate);

  if (aHasDate && bHasDate) {
    const dateDiff = new Date(a.dueDate) - new Date(b.dueDate);
    if (dateDiff !== 0) return dateDiff; // earlier date first
    return priorityRank(b.priority) - priorityRank(a.priority); // tie -> higher priority first
  }

  if (aHasDate && !bHasDate) return -1; // dated tasks always come before undated ones
  if (!aHasDate && bHasDate) return 1;

  // Neither has a due date — just sort by priority
  return priorityRank(b.priority) - priorityRank(a.priority);
}

function renderTaskList(tasks) {
  const list = document.getElementById("taskList");
  list.innerHTML = "";

  const sortedTasks = [...tasks].sort(compareTasks);

  if (sortedTasks.length === 0) {
    const empty = document.createElement("li");
    empty.className = "task-empty";
    empty.textContent = "No tasks yet — add one above to get started.";
    list.appendChild(empty);
    return;
  }

  for (const task of sortedTasks) {
    list.appendChild(buildTaskCard(task));
  }
}

function buildTaskCard(task) {
  const card = document.createElement("li");
  card.className = "task-card";
  if (task.status === "done") {
    card.classList.add("task-done");
  }

  // Checkbox: toggles between "pending" and "done"
  const checkbox = document.createElement("input");
  checkbox.type = "checkbox";
  checkbox.className = "task-checkbox";
  checkbox.checked = task.status === "done";
  checkbox.addEventListener("change", async () => {
    const newStatus = checkbox.checked ? "done" : "pending";
    const result = await apiFetch(`/api/tasks/${task.id}/status`, {
      method: "PATCH",
      body: JSON.stringify({ status: newStatus }),
    });
    if (result && result.ok) {
      card.classList.toggle("task-done", newStatus === "done");
    }
  });

  // The text content block: title + meta info (due date, priority, group)
  const details = document.createElement("div");
  details.className = "task-details";

  const title = document.createElement("p");
  title.className = "task-title";
  title.textContent = task.title;

  const meta = document.createElement("div");
  meta.className = "task-meta";

  if (task.dueDate) {
    const due = document.createElement("span");
    due.className = "task-badge task-badge-due";
    due.textContent = new Date(task.dueDate).toLocaleString();
    meta.appendChild(due);
  }

  const priority = document.createElement("span");
  priority.className = `task-badge task-badge-priority-${task.priority}`;
  priority.textContent = task.priority;
  meta.appendChild(priority);

  if (task.groupId) {
    const shared = document.createElement("span");
    shared.className = "task-badge task-badge-shared";
    shared.innerHTML = '<i class="fa-solid fa-users"></i> Shared';
    meta.appendChild(shared);
  }

  details.appendChild(title);
  details.appendChild(meta);

  // Edit button — turns this card into an editable form
  const editBtn = document.createElement("button");
  editBtn.type = "button";
  editBtn.className = "task-edit-btn";
  editBtn.textContent = "✎";
  editBtn.setAttribute("aria-label", "Edit task");
  editBtn.addEventListener("click", () => {
    showEditForm(card, task);
  });

  // Delete button
  const deleteBtn = document.createElement("button");
  deleteBtn.type = "button";
  deleteBtn.className = "task-delete-btn";
  deleteBtn.textContent = "✕";
  deleteBtn.setAttribute("aria-label", "Delete task");
  deleteBtn.addEventListener("click", async () => {
    const result = await apiFetch(`/api/tasks/${task.id}`, {
      method: "DELETE",
    });
    if (result && result.ok) {
      card.remove();
    } else if (result) {
      alert(result.data.error || "Could not delete that task.");
    }
  });

  card.appendChild(checkbox);
  card.appendChild(details);
  card.appendChild(editBtn);
  card.appendChild(deleteBtn);

  return card;
}

// -----------------------------------------------------------
// EDIT: replace a task card's content with an editable form
// -----------------------------------------------------------

function showEditForm(card, task) {
  card.innerHTML = ""; // clear out the normal view — the form replaces it entirely
  card.classList.add("task-editing");

  const heading = document.createElement("p");
  heading.className = "task-edit-heading";
  heading.textContent = "Editing task";

  const form = document.createElement("form");
  form.className = "task-edit-form";

  const titleLabel = document.createElement("label");
  titleLabel.textContent = "Title";
  const titleInput = document.createElement("input");
  titleInput.type = "text";
  titleInput.value = task.title;
  titleInput.required = true;

  const row = document.createElement("div");
  row.className = "task-edit-row";

  const dueWrap = document.createElement("div");
  const dueLabel = document.createElement("label");
  dueLabel.textContent = "Due date";
  const dueInput = document.createElement("input");
  dueInput.type = "datetime-local";
  if (task.dueDate) {
    // task.dueDate is stored as a UTC ISO string. A datetime-local
    // input needs a plain "local time" string with no timezone info,
    // so we shift by the browser's own timezone offset before slicing
    // it down to the "YYYY-MM-DDTHH:mm" shape the input expects.
    const dueDateObj = new Date(task.dueDate);
    const offsetMs = dueDateObj.getTimezoneOffset() * 60000;
    dueInput.value = new Date(dueDateObj.getTime() - offsetMs)
      .toISOString()
      .slice(0, 16);
  }
  dueWrap.appendChild(dueLabel);
  dueWrap.appendChild(dueInput);

  const priorityWrap = document.createElement("div");
  const priorityLabel = document.createElement("label");
  priorityLabel.textContent = "Priority";
  const prioritySelect = document.createElement("select");
  for (const level of ["low", "medium", "high"]) {
    const option = document.createElement("option");
    option.value = level;
    option.textContent = level.charAt(0).toUpperCase() + level.slice(1);
    if (level === task.priority) option.selected = true;
    prioritySelect.appendChild(option);
  }
  priorityWrap.appendChild(priorityLabel);
  priorityWrap.appendChild(prioritySelect);

  row.appendChild(dueWrap);
  row.appendChild(priorityWrap);

  const buttonRow = document.createElement("div");
  buttonRow.className = "task-edit-buttons";

  const saveBtn = document.createElement("button");
  saveBtn.type = "submit";
  saveBtn.className = "task-save-btn";
  saveBtn.textContent = "Save changes";

  const cancelBtn = document.createElement("button");
  cancelBtn.type = "button";
  cancelBtn.className = "task-cancel-btn";
  cancelBtn.textContent = "Cancel";
  cancelBtn.addEventListener("click", () => {
    loadTasks(); // simplest way back to the normal view: just reload from the server
  });

  buttonRow.appendChild(saveBtn);
  buttonRow.appendChild(cancelBtn);

  form.appendChild(titleLabel);
  form.appendChild(titleInput);
  form.appendChild(row);
  form.appendChild(buttonRow);

  form.addEventListener("submit", async (event) => {
    event.preventDefault();

    const result = await apiFetch(`/api/tasks/${task.id}`, {
      method: "PUT",
      body: JSON.stringify({
        title: titleInput.value,
        priority: prioritySelect.value,
        dueDate: dueInput.value ? new Date(dueInput.value).toISOString() : null,
      }),
    });

    if (result && !result.ok) {
      alert(result.data.error || "Could not update that task.");
      return;
    }

    loadTasks();
  });

  card.appendChild(heading);
  card.appendChild(form);
}

document
  .getElementById("createTaskForm")
  .addEventListener("submit", async (event) => {
    event.preventDefault();

    const title = document.getElementById("taskTitle").value;
    const dueDateInput = document.getElementById("taskDueDate").value;
    const priority = document.getElementById("taskPriority").value;
    const groupId = document.getElementById("taskGroup").value;

    const body = {
      title,
      priority,
      // datetime-local inputs give a value like "2026-08-10T18:00" with
      // no timezone info — new Date() on that assumes your local time,
      // and toISOString() converts it into the UTC format the backend expects.
      dueDate: dueDateInput ? new Date(dueDateInput).toISOString() : null,
      groupId: groupId || null,
    };

    const result = await apiFetch("/api/tasks", {
      method: "POST",
      body: JSON.stringify(body),
    });

    if (result && !result.ok) {
      alert(result.data.error || "Could not create that task.");
      return;
    }

    event.target.reset();
    loadTasks();
  });

// -----------------------------------------------------------
// LOGOUT
// -----------------------------------------------------------

document.getElementById("logoutLink").addEventListener("click", (event) => {
  event.preventDefault();
  localStorage.removeItem("taskbuddy_token");
  localStorage.removeItem("taskbuddy_user");
  window.location.href = "login.html";
});

// -----------------------------------------------------------
// KICK EVERYTHING OFF
// -----------------------------------------------------------

loadUser();
loadGroups();
loadTasks();
