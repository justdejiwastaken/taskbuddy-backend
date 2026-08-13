// ---------------------------------------------------------
// SETUP
// ---------------------------------------------------------

// Loads the secrets from your .env file (DATABASE_URL, JWT_SECRET, etc.)
require("dotenv").config();

const express = require("express");
const bcrypt = require("bcrypt");
const jwt = require("jsonwebtoken");
const cors = require("cors");
const cron = require("node-cron");
// Note: we no longer use nodemailer here. Render's free tier blocks
// outbound SMTP connections (the protocol nodemailer/Ethereal rely
// on), so instead we send email through Resend's plain HTTPS API,
// which isn't affected by that restriction. See sendEmail() below.
const rateLimit = require("express-rate-limit");
const { PrismaClient } = require("@prisma/client");
const crypto = require("crypto"); // built into Node — no install needed

// Where your frontend lives, used to build links inside emails (like
// password reset links). Defaults to Live Server's usual address for
// local testing; set a FRONTEND_URL environment variable on Render
// once your frontend is deployed somewhere public.
const FRONTEND_URL = process.env.FRONTEND_URL || "http://127.0.0.1:5500";

const app = express();

// Render (and most hosting platforms) sit your app behind their own
// proxy server, which adds an X-Forwarded-For header showing the
// visitor's real IP address. Express ignores that header by default,
// as a security precaution — trusting it blindly would let anyone
// fake their IP just by setting that header themselves. Since
// Render's proxy is legitimate, this line tells Express it's safe
// to trust exactly one layer of proxy in front of it. Without this,
// express-rate-limit can't tell requests apart by IP and throws the
// validation error you saw.
app.set("trust proxy", 1);
const prisma = new PrismaClient(); // this is how your code talks to the database

app.use(cors()); // allows your frontend (different address) to talk to this server
app.use(express.json()); // lets your server understand JSON data sent by the frontend

// ---------------------------------------------------------
// A SIMPLE TEST ROUTE
// ---------------------------------------------------------
// Visit http://localhost:3000 in your browser to check the server is alive.

app.get("/", (req, res) => {
  res.json({ status: "ok" });
});

// ---------------------------------------------------------
// RATE LIMITING
// ---------------------------------------------------------
// Signup and login are the two routes most likely to be targeted
// by someone trying to guess passwords or spam-create accounts.
// This limits each IP address to 10 attempts every 15 minutes on
// those two routes specifically — normal users will never notice
// it, but it makes brute-force attempts impractical.

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 10,
  message: { error: "Too many attempts. Please try again in 15 minutes." },
});

// ---------------------------------------------------------
// SIGNUP
// ---------------------------------------------------------
// POST http://localhost:3000/api/auth/signup
// Body (JSON): { "name": "Jane Doe", "email": "jane@example.com", "password": "something" }

app.post("/api/auth/signup", authLimiter, async (req, res) => {
  try {
    const { name, email, password } = req.body;

    if (!name || !email || !password) {
      return res
        .status(400)
        .json({ error: "Name, email, and password are all required." });
    }

    // Check if someone already used this email
    const existingUser = await prisma.user.findUnique({ where: { email } });
    if (existingUser) {
      return res
        .status(409)
        .json({ error: "An account with this email already exists." });
    }

    // Never store the real password. Scramble it first.
    const passwordHash = await bcrypt.hash(password, 10);

    const user = await prisma.user.create({
      data: { name, email, passwordHash },
    });

    // Create a signed "ticket" (JWT) proving this user is logged in
    const token = jwt.sign(
      { userId: user.id, email: user.email },
      process.env.JWT_SECRET,
      { expiresIn: "7d" },
    );

    res.status(201).json({
      token,
      user: { id: user.id, name: user.name, email: user.email },
    });
  } catch (error) {
    console.error(error);
    res
      .status(500)
      .json({ error: "Something went wrong creating your account." });
  }
});

// ---------------------------------------------------------
// LOGIN
// ---------------------------------------------------------
// POST http://localhost:3000/api/auth/login
// Body (JSON): { "email": "jane@example.com", "password": "something" }

app.post("/api/auth/login", authLimiter, async (req, res) => {
  try {
    const { email, password } = req.body;

    if (!email || !password) {
      return res
        .status(400)
        .json({ error: "Email and password are required." });
    }

    const user = await prisma.user.findUnique({ where: { email } });
    if (!user) {
      return res.status(401).json({ error: "Incorrect email or password." });
    }

    // Compare the typed password against the stored scrambled version
    const passwordMatches = await bcrypt.compare(password, user.passwordHash);
    if (!passwordMatches) {
      return res.status(401).json({ error: "Incorrect email or password." });
    }

    const token = jwt.sign(
      { userId: user.id, email: user.email },
      process.env.JWT_SECRET,
      { expiresIn: "7d" },
    );

    res.json({
      token,
      user: { id: user.id, name: user.name, email: user.email },
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Something went wrong logging you in." });
  }
});

// ---------------------------------------------------------
// FORGOT PASSWORD (step 1: request a reset link)
// ---------------------------------------------------------
// POST http://localhost:3000/api/auth/forgot
// Body (JSON): { "email": "jane@example.com" }

app.post("/api/auth/forgot", authLimiter, async (req, res) => {
  try {
    const { email } = req.body;
    if (!email) {
      return res.status(400).json({ error: "Email is required." });
    }

    const user = await prisma.user.findUnique({ where: { email } });

    // Important: we send back the EXACT SAME response whether or not
    // this email actually has an account. If we said "no account
    // found" for unknown emails and "check your inbox" for real
    // ones, anyone could use this route to test which emails are
    // registered on Task Buddy — a privacy leak called "email
    // enumeration." Responding identically either way closes that off.
    const genericMessage = {
      message:
        "If an account exists for that email, a password reset link has been sent.",
    };

    if (!user) {
      return res.json(genericMessage);
    }

    // Generate a long random, unguessable token
    const token = crypto.randomBytes(32).toString("hex");
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000); // valid for 1 hour

    await prisma.passwordResetToken.create({
      data: { token, userId: user.id, expiresAt },
    });

    const resetLink = `${FRONTEND_URL}/reset-password.html?token=${token}`;

    await sendEmail({
      to: user.email,
      subject: "Reset your Task Buddy password",
      text: `Hi ${user.name},\n\nClick this link to reset your password:\n${resetLink}\n\nThis link expires in 1 hour. If you didn't request this, you can safely ignore this email.`,
    });

    res.json(genericMessage);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Something went wrong. Please try again." });
  }
});

// ---------------------------------------------------------
// RESET PASSWORD (step 2: actually set the new password)
// ---------------------------------------------------------
// POST http://localhost:3000/api/auth/reset
// Body (JSON): { "token": "the-long-token-from-the-email-link", "newPassword": "..." }

app.post("/api/auth/reset", authLimiter, async (req, res) => {
  try {
    const { token, newPassword } = req.body;

    if (!token || !newPassword) {
      return res
        .status(400)
        .json({ error: "A token and a new password are both required." });
    }

    const resetToken = await prisma.passwordResetToken.findUnique({
      where: { token },
    });

    // Reject if the token doesn't exist, was already used once before,
    // or its expiry time has passed. All three get the same message
    // on purpose — no need to tell an attacker which specific reason
    // it failed for.
    const tokenIsInvalid =
      !resetToken || resetToken.used || resetToken.expiresAt < new Date();

    if (tokenIsInvalid) {
      return res.status(400).json({
        error:
          "This reset link is invalid or has expired. Please request a new one.",
      });
    }

    const passwordHash = await bcrypt.hash(newPassword, 10);

    await prisma.user.update({
      where: { id: resetToken.userId },
      data: { passwordHash },
    });

    // Mark it used immediately so this exact link can never be
    // replayed to reset the password a second time.
    await prisma.passwordResetToken.update({
      where: { id: resetToken.id },
      data: { used: true },
    });

    res.json({ message: "Your password has been reset. You can now log in." });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Something went wrong. Please try again." });
  }
});

// ---------------------------------------------------------
// AUTH MIDDLEWARE
// ---------------------------------------------------------
// This function runs BEFORE any route that needs a logged-in user.
// It checks for a valid token and, if found, attaches the user's info to req.user.

function requireAuth(req, res, next) {
  const authHeader = req.headers.authorization; // expects: "Bearer <token>"
  const token = authHeader && authHeader.split(" ")[1];

  if (!token) {
    return res.status(401).json({ error: "No token provided. Please log in." });
  }

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    req.user = decoded; // now every route below can use req.user.userId
    next(); // move on to the actual route
  } catch (error) {
    return res
      .status(401)
      .json({ error: "Invalid or expired token. Please log in again." });
  }
}

// ---------------------------------------------------------
// AN EXAMPLE PROTECTED ROUTE
// ---------------------------------------------------------
// Try calling this WITHOUT a token first (you should get a 401 error).
// Then call it again WITH the token you got from signup/login,
// in the Authorization header as: Bearer <your-token-here>

app.get("/api/me", requireAuth, async (req, res) => {
  const user = await prisma.user.findUnique({
    where: { id: req.user.userId },
    select: { id: true, name: true, email: true, createdAt: true },
  });
  res.json(user);
});

// ===========================================================
// TASKS  (Stage 5)
// ===========================================================
// Every route below uses requireAuth, so req.user.userId is always
// available — it tells us exactly who is making the request.

// -----------------------------------------------------------
// HELPER: can this user see/edit a specific task?
// -----------------------------------------------------------
// A user is allowed to access a task if either:
//   1. They personally own it (task.ownerId matches them), OR
//   2. It belongs to a group, and they are a member of that group
// This one function gets reused by every route below so the
// permission logic only has to be written (and tested) once.

async function canAccessTask(userId, task) {
  if (task.ownerId === userId) {
    return true;
  }

  if (task.groupId) {
    const membership = await prisma.groupMember.findUnique({
      where: {
        groupId_userId: { groupId: task.groupId, userId },
      },
    });
    return Boolean(membership);
  }

  return false;
}

// -----------------------------------------------------------
// CREATE a task
// -----------------------------------------------------------
// POST http://localhost:3000/api/tasks
// Header: Authorization: Bearer <token>
// Body (JSON): {
//   "title": "Buy groceries",
//   "description": "Milk, eggs, bread",   <- optional
//   "dueDate": "2026-08-10T18:00:00.000Z", <- optional
//   "priority": "medium",                  <- optional, defaults to "medium"
//   "groupId": null                        <- optional, only if sharing with a group
// }

app.post("/api/tasks", requireAuth, async (req, res) => {
  try {
    const { title, description, dueDate, priority, groupId } = req.body;

    if (!title) {
      return res.status(400).json({ error: "A task needs a title." });
    }

    // If they're trying to attach this task to a group, make sure
    // they're actually a member of that group first — otherwise
    // anyone could dump tasks into a group they don't belong to.
    if (groupId) {
      const membership = await prisma.groupMember.findUnique({
        where: { groupId_userId: { groupId, userId: req.user.userId } },
      });
      if (!membership) {
        return res
          .status(403)
          .json({ error: "You're not a member of that group." });
      }
    }

    const task = await prisma.task.create({
      data: {
        title,
        description: description || null,
        dueDate: dueDate ? new Date(dueDate) : null,
        priority: priority || "medium",
        ownerId: req.user.userId,
        groupId: groupId || null,
      },
    });

    // If this task has a due date, automatically schedule reminders for it.
    await scheduleRemindersForTask(task);

    res.status(201).json(task);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Something went wrong creating the task." });
  }
});

// -----------------------------------------------------------
// LIST tasks (personal tasks + tasks from every group you're in)
// -----------------------------------------------------------
// GET http://localhost:3000/api/tasks
// Header: Authorization: Bearer <token>

app.get("/api/tasks", requireAuth, async (req, res) => {
  try {
    // First, find every group this user belongs to.
    const memberships = await prisma.groupMember.findMany({
      where: { userId: req.user.userId },
      select: { groupId: true },
    });
    const groupIds = memberships.map((m) => m.groupId);

    // Then get tasks that are EITHER personally owned by them
    // OR belong to any of those groups.
    const tasks = await prisma.task.findMany({
      where: {
        OR: [{ ownerId: req.user.userId }, { groupId: { in: groupIds } }],
      },
      orderBy: { dueDate: "asc" },
    });

    res.json(tasks);
  } catch (error) {
    console.error(error);
    res
      .status(500)
      .json({ error: "Something went wrong fetching your tasks." });
  }
});

// -----------------------------------------------------------
// GET a single task
// -----------------------------------------------------------
// GET http://localhost:3000/api/tasks/:id
// Header: Authorization: Bearer <token>

app.get("/api/tasks/:id", requireAuth, async (req, res) => {
  try {
    const task = await prisma.task.findUnique({ where: { id: req.params.id } });

    if (!task) {
      return res.status(404).json({ error: "Task not found." });
    }

    const allowed = await canAccessTask(req.user.userId, task);
    if (!allowed) {
      return res
        .status(403)
        .json({ error: "You don't have access to this task." });
    }

    res.json(task);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Something went wrong fetching the task." });
  }
});

// -----------------------------------------------------------
// EDIT a task
// -----------------------------------------------------------
// PUT http://localhost:3000/api/tasks/:id
// Header: Authorization: Bearer <token>
// Body (JSON): any of the fields you want to change, e.g.
// { "title": "Buy groceries and snacks", "priority": "high" }

app.put("/api/tasks/:id", requireAuth, async (req, res) => {
  try {
    const existingTask = await prisma.task.findUnique({
      where: { id: req.params.id },
    });

    if (!existingTask) {
      return res.status(404).json({ error: "Task not found." });
    }

    const allowed = await canAccessTask(req.user.userId, existingTask);
    if (!allowed) {
      return res
        .status(403)
        .json({ error: "You don't have access to this task." });
    }

    const { title, description, dueDate, priority, status } = req.body;

    // dueDate needs special handling, unlike the other fields above.
    // For title/priority/etc., "not sent" and "sent as empty" look the
    // same and both just mean "leave it alone." But for a due date,
    // we need a THIRD option: "sent as null/empty on purpose, to clear
    // it." The ?? trick above can't tell those apart — it treats null
    // the same as "nothing sent." Checking whether the key exists in
    // the request body at all lets us tell the difference:
    //   - key missing entirely           -> keep the existing due date
    //   - key present, with a real value -> update to that new date
    //   - key present, but null/empty    -> clear the due date
    let newDueDate = existingTask.dueDate;
    if ("dueDate" in req.body) {
      newDueDate = dueDate ? new Date(dueDate) : null;
    }

    const updatedTask = await prisma.task.update({
      where: { id: req.params.id },
      data: {
        // Only overwrite a field if a new value was actually sent.
        // Otherwise keep whatever was already there.
        title: title ?? existingTask.title,
        description: description ?? existingTask.description,
        dueDate: newDueDate,
        priority: priority ?? existingTask.priority,
        status: status ?? existingTask.status,
      },
    });

    // The due date may have changed — throw out the old reminders
    // and schedule fresh ones based on the current due date.
    await scheduleRemindersForTask(updatedTask);

    res.json(updatedTask);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Something went wrong updating the task." });
  }
});

// -----------------------------------------------------------
// QUICK STATUS TOGGLE (e.g. checking a task off as done)
// -----------------------------------------------------------
// PATCH http://localhost:3000/api/tasks/:id/status
// Header: Authorization: Bearer <token>
// Body (JSON): { "status": "done" }   <- "pending" | "in_progress" | "done"

app.patch("/api/tasks/:id/status", requireAuth, async (req, res) => {
  try {
    const { status } = req.body;
    const validStatuses = ["pending", "in_progress", "done"];

    if (!validStatuses.includes(status)) {
      return res
        .status(400)
        .json({ error: "Status must be pending, in_progress, or done." });
    }

    const existingTask = await prisma.task.findUnique({
      where: { id: req.params.id },
    });
    if (!existingTask) {
      return res.status(404).json({ error: "Task not found." });
    }

    const allowed = await canAccessTask(req.user.userId, existingTask);
    if (!allowed) {
      return res
        .status(403)
        .json({ error: "You don't have access to this task." });
    }

    const updatedTask = await prisma.task.update({
      where: { id: req.params.id },
      data: { status },
    });

    res.json(updatedTask);
  } catch (error) {
    console.error(error);
    res
      .status(500)
      .json({ error: "Something went wrong updating the status." });
  }
});

// -----------------------------------------------------------
// DELETE a task
// -----------------------------------------------------------
// DELETE http://localhost:3000/api/tasks/:id
// Header: Authorization: Bearer <token>
//
// Note: only the task's OWNER can delete it, even for group tasks.
// This is a deliberate, stricter rule than editing — you don't want
// any random group member able to permanently remove someone else's
// task. (Group owners/admins getting delete rights too is a
// reasonable future upgrade once group roles are built out.)

app.delete("/api/tasks/:id", requireAuth, async (req, res) => {
  try {
    const existingTask = await prisma.task.findUnique({
      where: { id: req.params.id },
    });

    if (!existingTask) {
      return res.status(404).json({ error: "Task not found." });
    }

    if (existingTask.ownerId !== req.user.userId) {
      return res
        .status(403)
        .json({ error: "Only the task owner can delete it." });
    }

    await prisma.task.delete({ where: { id: req.params.id } });

    res.json({ message: "Task deleted." });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Something went wrong deleting the task." });
  }
});

// ===========================================================
// GROUPS  (Stage 6)
// ===========================================================
// This is what makes task SHARING actually work. A group is just
// a named collection of users (via the GroupMember table). Any
// task with a matching groupId becomes visible to every member —
// that logic already exists in your task routes above, so this
// stage is really just about letting groups exist and letting
// people join them.

// -----------------------------------------------------------
// CREATE a group
// -----------------------------------------------------------
// POST http://localhost:3000/api/groups
// Header: Authorization: Bearer <token>
// Body (JSON): { "name": "Roommates" }
//
// Important detail: creating the Group row alone is NOT enough
// to give the creator access to it. Your canAccessTask() helper
// checks the GroupMember table, not Group.ownerId. So we create
// BOTH the group AND a GroupMember row for the creator (with role
// "owner") in a single nested write, so they're immediately able
// to see and add tasks to their own group.

app.post("/api/groups", requireAuth, async (req, res) => {
  try {
    const { name } = req.body;

    if (!name) {
      return res.status(400).json({ error: "A group needs a name." });
    }

    const group = await prisma.group.create({
      data: {
        name,
        ownerId: req.user.userId,
        members: {
          create: { userId: req.user.userId, role: "owner" },
        },
      },
      include: {
        members: {
          include: { user: { select: { id: true, name: true, email: true } } },
        },
      },
    });

    res.status(201).json(group);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Something went wrong creating the group." });
  }
});

// -----------------------------------------------------------
// LIST every group the logged-in user belongs to
// -----------------------------------------------------------
// GET http://localhost:3000/api/groups
// Header: Authorization: Bearer <token>
//
// This is what the dashboard uses to show "My Groups" and to
// populate the "share with a group" dropdown when creating a task.

app.get("/api/groups", requireAuth, async (req, res) => {
  try {
    const memberships = await prisma.groupMember.findMany({
      where: { userId: req.user.userId },
      include: {
        group: {
          include: {
            members: {
              include: {
                user: { select: { id: true, name: true, email: true } },
              },
            },
          },
        },
      },
    });

    // We queried memberships, but the frontend just wants a plain
    // list of groups — so unwrap one level.
    const groups = memberships.map((m) => m.group);

    res.json(groups);
  } catch (error) {
    console.error(error);
    res
      .status(500)
      .json({ error: "Something went wrong fetching your groups." });
  }
});

// -----------------------------------------------------------
// GET a group's details and its members
// -----------------------------------------------------------
// GET http://localhost:3000/api/groups/:id
// Header: Authorization: Bearer <token>
//
// Only current members can view a group's details — this stops
// someone from snooping on a group's member list just by guessing
// or brute-forcing its id.

app.get("/api/groups/:id", requireAuth, async (req, res) => {
  try {
    const membership = await prisma.groupMember.findUnique({
      where: {
        groupId_userId: { groupId: req.params.id, userId: req.user.userId },
      },
    });

    if (!membership) {
      return res
        .status(403)
        .json({ error: "You're not a member of this group." });
    }

    const group = await prisma.group.findUnique({
      where: { id: req.params.id },
      include: {
        members: {
          include: { user: { select: { id: true, name: true, email: true } } },
        },
      },
    });

    if (!group) {
      return res.status(404).json({ error: "Group not found." });
    }

    res.json(group);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Something went wrong fetching the group." });
  }
});

// -----------------------------------------------------------
// INVITE someone to a group by email
// -----------------------------------------------------------
// POST http://localhost:3000/api/groups/:id/invite
// Header: Authorization: Bearer <token>
// Body (JSON): { "email": "friend@example.com" }
//
// Only the group's owner can invite people, for now. (Letting any
// member invite others is a reasonable thing to allow later — this
// is just the simpler, safer starting rule.)

app.post("/api/groups/:id/invite", requireAuth, async (req, res) => {
  try {
    const { email } = req.body;

    if (!email) {
      return res.status(400).json({ error: "An email address is required." });
    }

    const group = await prisma.group.findUnique({
      where: { id: req.params.id },
    });
    if (!group) {
      return res.status(404).json({ error: "Group not found." });
    }

    if (group.ownerId !== req.user.userId) {
      return res
        .status(403)
        .json({ error: "Only the group owner can invite people." });
    }

    const invitedUser = await prisma.user.findUnique({ where: { email } });
    if (!invitedUser) {
      return res
        .status(404)
        .json({ error: "No Task Buddy account found with that email." });
    }

    // Don't add the same person twice
    const alreadyMember = await prisma.groupMember.findUnique({
      where: { groupId_userId: { groupId: group.id, userId: invitedUser.id } },
    });
    if (alreadyMember) {
      return res
        .status(409)
        .json({ error: "That person is already in the group." });
    }

    const newMember = await prisma.groupMember.create({
      data: { groupId: group.id, userId: invitedUser.id, role: "member" },
      include: { user: { select: { id: true, name: true, email: true } } },
    });

    res.status(201).json(newMember);
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: "Something went wrong sending the invite." });
  }
});

// -----------------------------------------------------------
// REMOVE a member from a group
// -----------------------------------------------------------
// DELETE http://localhost:3000/api/groups/:id/members/:userId
// Header: Authorization: Bearer <token>
//
// Only the owner can remove people, and the owner can't remove
// themself this way (they'd need to delete the whole group instead,
// below) — otherwise a group could end up with no owner at all.

app.delete("/api/groups/:id/members/:userId", requireAuth, async (req, res) => {
  try {
    const group = await prisma.group.findUnique({
      where: { id: req.params.id },
    });
    if (!group) {
      return res.status(404).json({ error: "Group not found." });
    }

    if (group.ownerId !== req.user.userId) {
      return res
        .status(403)
        .json({ error: "Only the group owner can remove members." });
    }

    if (req.params.userId === group.ownerId) {
      return res
        .status(400)
        .json({ error: "The owner cannot be removed from the group." });
    }

    await prisma.groupMember.delete({
      where: {
        groupId_userId: { groupId: req.params.id, userId: req.params.userId },
      },
    });

    res.json({ message: "Member removed." });
  } catch (error) {
    console.error(error);
    res
      .status(500)
      .json({ error: "Something went wrong removing that member." });
  }
});

// -----------------------------------------------------------
// DELETE an entire group
// -----------------------------------------------------------
// DELETE http://localhost:3000/api/groups/:id
// Header: Authorization: Bearer <token>
//
// Owner only. Note: if this group still has tasks pointing to it,
// the database will refuse the delete (a "foreign key constraint"
// error) rather than silently orphaning those tasks. For now this
// will surface as a generic error — a good future improvement is
// checking for and handling leftover tasks first (e.g. reassigning
// them to their individual owners as personal tasks before deleting
// the group).

app.delete("/api/groups/:id", requireAuth, async (req, res) => {
  try {
    const group = await prisma.group.findUnique({
      where: { id: req.params.id },
    });
    if (!group) {
      return res.status(404).json({ error: "Group not found." });
    }

    if (group.ownerId !== req.user.userId) {
      return res
        .status(403)
        .json({ error: "Only the group owner can delete the group." });
    }

    // Remove all membership rows first, then the group itself.
    await prisma.groupMember.deleteMany({ where: { groupId: req.params.id } });
    await prisma.group.delete({ where: { id: req.params.id } });

    res.json({ message: "Group deleted." });
  } catch (error) {
    console.error(error);
    res
      .status(500)
      .json({
        error:
          "Something went wrong deleting the group. If it still has tasks attached, remove or reassign those first.",
      });
  }
});

// ===========================================================
// CALENDAR  (Stage 7)
// ===========================================================
// This is almost the exact same query as GET /api/tasks, with one
// extra filter added: only tasks whose dueDate falls inside a date
// range. This is what a calendar view on the frontend would call
// to render a specific month or week.

// GET http://localhost:3000/api/calendar?start=2026-08-01&end=2026-08-31
// Header: Authorization: Bearer <token>
//
// The response is grouped by date (e.g. "2026-08-10") so the
// frontend can drop each day's tasks straight onto a calendar grid
// without having to sort/group anything itself.

app.get("/api/calendar", requireAuth, async (req, res) => {
  try {
    const { start, end } = req.query;

    if (!start || !end) {
      return res
        .status(400)
        .json({
          error:
            "Both start and end query parameters are required, e.g. ?start=2026-08-01&end=2026-08-31",
        });
    }

    const startDate = new Date(start);
    const endDate = new Date(end);

    if (isNaN(startDate.getTime()) || isNaN(endDate.getTime())) {
      return res
        .status(400)
        .json({ error: "start and end must be valid dates." });
    }

    // Same "what can this user see" logic as GET /api/tasks
    const memberships = await prisma.groupMember.findMany({
      where: { userId: req.user.userId },
      select: { groupId: true },
    });
    const groupIds = memberships.map((m) => m.groupId);

    const tasks = await prisma.task.findMany({
      where: {
        AND: [
          { OR: [{ ownerId: req.user.userId }, { groupId: { in: groupIds } }] },
          { dueDate: { gte: startDate, lte: endDate } },
        ],
      },
      orderBy: { dueDate: "asc" },
    });

    // Group the flat list into { "2026-08-10": [task, task], "2026-08-12": [task] }
    const groupedByDate = {};
    for (const task of tasks) {
      const dateKey = task.dueDate.toISOString().split("T")[0]; // "2026-08-10T18:00:00Z" -> "2026-08-10"
      if (!groupedByDate[dateKey]) {
        groupedByDate[dateKey] = [];
      }
      groupedByDate[dateKey].push(task);
    }

    res.json(groupedByDate);
  } catch (error) {
    console.error(error);
    res
      .status(500)
      .json({ error: "Something went wrong fetching the calendar." });
  }
});

// ===========================================================
// REMINDERS  (Stage 8)
// ===========================================================
// Two moving parts here:
//   1. Whenever a task gets a due date, we schedule Reminder rows
//      in the database ahead of time (e.g. 24h before, 1h before).
//   2. A background job (cron) checks every minute for reminders
//      whose time has arrived, and emails the right people.
//
// This is different from every route above — nothing about this
// runs because of an incoming request. It just runs on its own,
// forever, as long as your server process is alive.

// -----------------------------------------------------------
// EMAIL SETUP (using Ethereal — a free fake inbox for testing)
// -----------------------------------------------------------
// Resend sends email over plain HTTPS (a normal web request), which
// isn't affected by Render's SMTP port blocking. This one function
// is now the only place that actually sends an email — both the
// reminder system and the password reset route call it.

async function sendEmail({ to, subject, text }) {
  const apiKey = process.env.RESEND_API_KEY;

  if (!apiKey) {
    console.error("RESEND_API_KEY is not set — skipping email send.");
    return;
  }

  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      // Until you verify your own domain with Resend, you can only
      // send FROM this default sandbox address, and only TO the
      // email you signed up to Resend with.
      from: "Task Buddy <onboarding@resend.dev>",
      to,
      subject,
      text,
    }),
  });

  if (!response.ok) {
    const errorBody = await response.text();
    console.error(`Failed to send email to ${to}:`, errorBody);
  } else {
    console.log(`Email sent to ${to}: "${subject}"`);
  }
}

// -----------------------------------------------------------
// HELPER: schedule reminders for a task based on its due date
// -----------------------------------------------------------
// Called automatically whenever a task is created or edited.
// We always clear out any old reminders first — this matters if
// someone changes a task's due date, so we don't leave stale
// reminders pointing at the old time.

async function scheduleRemindersForTask(task) {
  await prisma.reminder.deleteMany({ where: { taskId: task.id } });

  if (!task.dueDate) {
    return; // no due date means nothing to remind anyone about
  }

  const due = new Date(task.dueDate);
  const oneDayBefore = new Date(due.getTime() - 24 * 60 * 60 * 1000);
  const oneHourBefore = new Date(due.getTime() - 60 * 60 * 1000);

  // Note: if a due date is very soon (like a few minutes from now,
  // which is handy for testing), both of these times will already
  // be in the past. That's fine — the cron job below treats "in the
  // past and not sent yet" as "due right now," so it'll fire on the
  // very next check instead of waiting a full day/hour.
  await prisma.reminder.createMany({
    data: [
      { taskId: task.id, remindAt: oneDayBefore },
      { taskId: task.id, remindAt: oneHourBefore },
    ],
  });
}

// -----------------------------------------------------------
// HELPER: who should be emailed about this task?
// -----------------------------------------------------------
// Personal task -> just the owner.
// Group task -> every member of that group, not just the owner,
// since a shared deadline should remind the whole group.

async function getRecipientsForTask(task) {
  if (task.groupId) {
    const members = await prisma.groupMember.findMany({
      where: { groupId: task.groupId },
      include: { user: true },
    });
    return members.map((m) => m.user);
  }

  const owner = await prisma.user.findUnique({ where: { id: task.ownerId } });
  return owner ? [owner] : [];
}

// -----------------------------------------------------------
// HELPER: actually send the reminder email
// -----------------------------------------------------------

async function sendReminderEmail(reminder) {
  const task = await prisma.task.findUnique({ where: { id: reminder.taskId } });
  if (!task) return; // task was deleted after the reminder was scheduled

  const recipients = await getRecipientsForTask(task);

  for (const person of recipients) {
    await sendEmail({
      to: person.email,
      subject: `Reminder: "${task.title}" is due soon`,
      text: `Hey ${person.name}, just a reminder that "${task.title}" is due on ${task.dueDate.toLocaleString()}.`,
    });
  }
}

// -----------------------------------------------------------
// THE BACKGROUND JOB
// -----------------------------------------------------------
// Runs every minute (good for testing — in a real production app
// you'd likely widen this to every 5-10 minutes to reduce load).
// Each run: find every reminder whose time has come and hasn't
// been sent yet, email it, then mark it sent so it never fires twice.

cron.schedule("* * * * *", async () => {
  const dueReminders = await prisma.reminder.findMany({
    where: {
      remindAt: { lte: new Date() },
      sent: false,
    },
  });

  for (const reminder of dueReminders) {
    await sendReminderEmail(reminder);
    await prisma.reminder.update({
      where: { id: reminder.id },
      data: { sent: true },
    });
  }
});

// ---------------------------------------------------------
// START THE SERVER
// ---------------------------------------------------------

const PORT = 3000;
app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});
